const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');

const { overrides } = require('../package.json');
const { packages } = require('../package-lock.json');
const metroCopies = Object.keys(packages).filter(
  (name) => name === 'node_modules/metro' || name.endsWith('/node_modules/metro'),
);
if (metroCopies.length !== 1 || metroCopies[0] !== 'node_modules/metro') {
  throw new Error('The Metro compatibility adapter expects one top-level Metro installation');
}

const metroManifest = require.resolve('metro/package.json');
const { version: metroVersion } = require(metroManifest);
if (overrides[`metro@${metroVersion}`]?.['image-size'] !== '2.0.3') {
  throw new Error(`Review the image-size override for Metro ${metroVersion} before upgrading`);
}
const loadFromMetro = createRequire(metroManifest);
if (typeof loadFromMetro('image-size').imageSize !== 'function' ||
    typeof loadFromMetro('image-size/fromFile').imageSizeFromFile !== 'function') {
  throw new Error('The Metro compatibility adapter requires image-size v2 exports');
}

const patches = new Map();

function replaceExport(packageName, relativeFile, previous, updated) {
  const packageRoot = path.dirname(require.resolve(packageName + '/package.json'));
  const filename = path.join(packageRoot, relativeFile);
  const original = patches.get(filename) ?? fs.readFileSync(filename, 'utf8');
  if (original.includes(updated)) return;
  const index = original.indexOf(previous);
  if (index === -1 || index !== original.lastIndexOf(previous)) {
    throw new Error(`Review the dependency compatibility adapter for ${packageName}/${relativeFile}`);
  }
  patches.set(filename, original.slice(0, index) + updated + original.slice(index + previous.length));
}

// Metro 0.80–0.82 uses the image-size v1 callable export. Keep its
// buffer path synchronous and use v2's file API inside the async asset reader.
const assetsFile = 'src/Assets.js';
replaceExport(
  'metro',
  assetsFile,
  'const getImageSize = require("image-size");',
  'const { imageSize: getImageSize } = require("image-size");\nconst { imageSizeFromFile } = require("image-size/fromFile");',
);
replaceExport(
  'metro',
  assetsFile,
  'const dimensions = isImage ? getImageSize(isImageInput) : null;',
  'const dimensions = isImage\n    ? typeof isImageInput === "string"\n      ? await imageSizeFromFile(isImageInput)\n      : getImageSize(isImageInput)\n    : null;',
);

// Query String v9 publishes its helpers through a default export.
for (const file of ['build/fork/getPathFromState.js', 'build/fork/getPathFromState-forks.js']) {
  replaceExport(
    'expo-router',
    file,
    'const queryString = __importStar(require("query-string"));',
    'const queryString = __importStar(require("query-string")).default;',
  );
}

// Validate every upstream marker before applying any changes.
for (const [filename, content] of patches) fs.writeFileSync(filename, content);
