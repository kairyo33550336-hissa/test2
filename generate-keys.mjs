import webpush from 'web-push';
import {writeFileSync} from 'node:fs';
const keys=webpush.generateVAPIDKeys();
writeFileSync('vapid.private.json', JSON.stringify(keys,null,2), {flag:'wx',mode:0o600});
console.log('公開鍵のみ（テストページに貼り付け）:\n'+keys.publicKey);
console.log('秘密鍵は vapid.private.json に保存しました。GitHubに公開しないでください。');
