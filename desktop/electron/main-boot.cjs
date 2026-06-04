const path = require('path');
const { app } = require('electron');

if (app.isPackaged) {
  require('bytenode');
  require(path.join(__dirname, 'main.jsc'));
} else {
  const { pathToFileURL } = require('url');
  import(pathToFileURL(path.join(__dirname, 'main.js')).href);
}
