# 組み立て済みの部品

- `purin-engine-*.tgz`: 3D の画面のプリンエンジン（Apache-2.0）。直す時はここではなくエンジンのリポジトリで直し、そこで `npm pack --pack-destination ../jsim/vendor` してから、こちらで `npm install ./vendor/purin-engine-<版>.tgz`
