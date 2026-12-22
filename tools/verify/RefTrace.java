// 本家（Java 版 JaamSim）の正解を取る道具。モデルを 1 回（反復 1 回・100 時間まで）流し、次の 2 つを出す
// - 事象の記録: 事象の実行・予約・取り消し・条件の判定を、起きた順に 1 行ずつ。10000 行ごとに、そこまでの CRC32 を出す
// - 終わった時の、全オブジェクトの全出力（名前.出力<TAB>値）
// 使い方: java -cp クラス:jar/*:. RefTrace モデル.cfg [記録を全部書き出すファイル]
import java.io.BufferedWriter;
import java.io.File;
import java.io.FileWriter;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.zip.CRC32;
import com.jaamsim.basicsim.Entity;
import com.jaamsim.basicsim.JaamSimModel;
import com.jaamsim.basicsim.RunListener;
import com.jaamsim.events.EventTraceListener;
import com.jaamsim.events.ProcessTarget;
import com.jaamsim.input.InputAgent;
import com.jaamsim.input.ValueHandle;

public class RefTrace implements EventTraceListener {
	private final CRC32 crc = new CRC32();
	private final StringBuilder sb = new StringBuilder();
	private final StringBuilder marks = new StringBuilder();
	private long n = 0, events = 0;
	private BufferedWriter full = null;

	// 終わった後の記録（最後の処理の終わり）は、Java では間に合うかどうかが毎回違うので数えない
	private volatile boolean ended = false;
	private synchronized void put(String s) {
		if (ended) return;
		sb.append(s).append('\n');
		if (++n % 10000 == 0) flush();
	}
	private void flush() {
		crc.update(sb.toString().getBytes(StandardCharsets.UTF_8));
		if (full != null) try { full.write(sb.toString()); } catch (Exception e) { throw new RuntimeException(e); }
		sb.setLength(0);
		marks.append("#trace ").append(n).append('\t').append(Long.toHexString(crc.getValue())).append('\n');
	}
	private static String d(ProcessTarget t) { String s = t.getDescription(); return s == null ? "" : s; }
	public void traceEvent(long k, int p, ProcessTarget t) { events++; put("E " + k + " " + p + " " + d(t)); }
	public void traceWait(long k, int p, ProcessTarget t) { put("W " + k + " " + p); }
	public void traceSchedProcess(long k, int p, ProcessTarget t) { put("S " + k + " " + p + " " + d(t)); }
	public void traceProcessStart(ProcessTarget t) { put("P " + d(t)); }
	public void traceProcessEnd() { put("X"); }
	public void traceInterrupt(long k, int p, ProcessTarget t) { put("I " + k + " " + p + " " + d(t)); }
	public void traceKill(long k, int p, ProcessTarget t) { put("K " + k + " " + p + " " + d(t)); }
	public void traceWaitUntil() { put("U"); }
	public void traceSchedUntil(ProcessTarget t) { put("V " + d(t)); }
	public void traceConditionalEval(ProcessTarget t) { put("C " + d(t)); }
	public void traceConditionalEvalEnded(boolean w, ProcessTarget t) { put("D " + w + " " + d(t)); }

	public static void main(String[] args) throws Exception {
		File file = new File(args[0]).getAbsoluteFile();
		RefTrace tr = new RefTrace();
		if (args.length > 1) tr.full = new BufferedWriter(new FileWriter(args[1]));
		JaamSimModel sm = new JaamSimModel(file.getName());
		sm.autoLoad();
		sm.setBatchRun(true);
		sm.configure(file);
		sm.postLoad();
		if (sm.getNumErrors() > 0) { System.out.println("入力のエラー\t" + sm.getNumErrors()); System.exit(2); }
		double cap = Double.parseDouble(System.getProperty("cap", "100"));
		if (sm.getSimulation().getRunDuration() > cap * 3600.0d)
			sm.setInput("Simulation", "RunDuration", cap + " h");
		sm.setInput("Simulation", "NumberOfReplications", "1");
		sm.setInput("Simulation", "PauseTime", "");
		CountDownLatch done = new CountDownLatch(1);
		long t0 = System.nanoTime();
		sm.start(new RunListener() {
			@Override public void runEnded() { tr.ended = true; done.countDown(); }
			@Override public void handleRuntimeError(JaamSimModel m, Throwable t) { System.out.println("実行の誤り\t" + t); done.countDown(); }
		}, tr);
		done.await();
		double sec = (System.nanoTime() - t0) / 1e9;
		tr.flush();
		if (tr.full != null) tr.full.close();
		System.out.print(tr.marks);
		System.out.println("#events\t" + tr.events);
		System.out.println("#seconds\t" + sec);
		double t = sm.getSimTime();
		System.out.println("simTime\t" + t);
		int num = 0;
		for (Entity ent : sm.getClonesOfIterator(Entity.class)) {
			num++;
			// 荷物が何十万個も残る例題では全部は書き出せないので、5000 個より先は 50 個に 1 個だけ見る
			if (num > 5000 && num % 50 != 0) continue;
			for (ValueHandle out : ent.getAllOutputs()) {
				// 参照とつながりの一覧は 1 つ読むたびに全部品を調べるので、部品（荷物を含む）が何万もあると終わらない。先頭の 500 個だけ比べる
				if (num > 500 && (out.getName().equals("EntityReferenceList") || out.getName().equals("EntityDependentList")
						|| out.getName().equals("NextList") || out.getName().equals("PreviousList"))) continue;
				String s;
				try { s = InputAgent.getValueAsString(sm, out, t, "%s", 1.0d, ""); }
				catch (Throwable e) { s = "誤り " + e.getClass().getSimpleName(); }
				System.out.println(ent.getName() + "." + out.getName() + "\t" + s.replace('\n', ' '));
			}
		}
		System.out.flush();
		System.exit(0);
	}
}
