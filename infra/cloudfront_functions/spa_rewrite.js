// 画面（S3）へのリクエストで動く関数（CloudFront Functions。viewer-request）。
// 画面の URL（/w/1/c/2 など）は S3 にファイルがないので、index.html を返すように書き換える。
// 最後の部分に「.」があるもの（/assets/index-xxxx.js など）は、ファイルとしてそのまま取る。画面の URL には「.」が入らない。
// CloudFront の「エラーのときに index.html を返す」設定は使わない（API の 404・403 まで画面に置き換わるため）
function handler(event) {
  var request = event.request
  if (request.uri.split('/').pop().indexOf('.') === -1) {
    request.uri = '/index.html'
  }
  return request
}
