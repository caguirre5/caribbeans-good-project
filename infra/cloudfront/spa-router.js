function handler(event) {
  var request = event.request;
  var uri = request.uri;
  var lastSegment = uri.substring(uri.lastIndexOf('/') + 1);
  var isAsset = uri === '/assets' || uri.indexOf('/assets/') === 0;

  if ((request.method === 'GET' || request.method === 'HEAD') &&
      !isAsset && lastSegment.indexOf('.') === -1) {
    request.uri = '/index.html';
  }

  return request;
}
