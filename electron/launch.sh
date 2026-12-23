#!/bin/sh
# Linux で入れたアプリの入口。「jsim run 行.cfg」のように命令が付いていればコマンド、そうでなければ画面
here=$(dirname "$(readlink -f "$0")")
word=${1-}
[ "$word" = --no-sandbox ] && word=${2-}   # AppImage の起動役が前に足すことがある
case $word in
	--help | -h | --version) cli=1 ;;
	"" | *[!a-z]*) cli= ;;
	*) cli=1 ;;
esac
if [ -n "$cli" ]; then
	[ "$1" = --no-sandbox ] && shift
	ELECTRON_RUN_AS_NODE=1 exec "$here/jsim.bin" "$here/resources/app.asar/dist/cli/jsim.mjs" "$@"
fi
exec "$here/jsim.bin" "$@"
