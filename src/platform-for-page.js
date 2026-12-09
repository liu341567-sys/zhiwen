'use strict';

const presets = require('./platform-presets.json');

function platformForPage(url) {
  let page;
  try { page = new URL(url); }
  catch { return undefined; }
  if (page.protocol !== 'https:' && page.protocol !== 'http:') return undefined;
  const host = page.hostname.replace(/\.$/, '');
  return presets.find(({ pageHost }) => host === pageHost || host.endsWith(`.${pageHost}`));
}

module.exports = { platformForPage };
