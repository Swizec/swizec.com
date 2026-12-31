import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { imageNavigationScript, isLocalImageHref } from '../lib/image-navigation.ts';

const origin = 'https://swizec.com';

// Load the layout script before a simulated Timber listener, just as on a
// fresh document. A native navigation must survive without preventDefault().
function navigate(href, { sameDocument = false, ...options } = {}) {
  const navigation = new EventTarget();
  runInNewContext(imageNavigationScript, { window: { navigation }, location: { origin }, URL });
  navigation.addEventListener('navigate', event => event.preventDefault());
  const event = Object.assign(new Event('navigate', { cancelable: true }), {
    canIntercept: true,
    destination: { url: new URL(href, origin).href, sameDocument },
    ...options,
  });
  return navigation.dispatchEvent(event);
}

test('full-size images bypass Timber on click and Forward', () => {
  for (const href of [
    '/assets/photo-123.jpeg',
    '/wp-content/uploads/2013/02/da-vinci-entrance.jpg',
    './img/12:30.PNG?size=full#detail',
    '/pages/img/diagram.svg',
  ]) {
    assert.equal(isLocalImageHref(href), true, href);
    assert.equal(navigate(href, { navigationType: 'push' }), true, href);
    assert.equal(navigate(href, { navigationType: 'traverse' }), true, href);
  }
});

test('page links and same-document history still reach Timber', () => {
  for (const href of ['/blog/the-backend-iceberg', '/blog?image=cover.jpg', '/about#photo.png', '/books']) {
    assert.equal(isLocalImageHref(href), false, href);
    assert.equal(navigate(href), false, href);
  }
  assert.equal(navigate('/photo.jpg', { sameDocument: true }), false);
});

test('image handling leaves external URLs, forms and downloads alone', () => {
  for (const href of ['//example.com/file.jpg', 'https://example.com/file.jpg', 'mailto:photo.jpg']) {
    assert.equal(isLocalImageHref(href), false, href);
    assert.equal(navigate(href), false, href);
  }
  assert.equal(navigate('/photo.jpg', { formData: {} }), false);
  assert.equal(navigate('/photo.jpg', { downloadRequest: '' }), false);
  assert.doesNotThrow(() => runInNewContext(imageNavigationScript, { window: {} }));
});
