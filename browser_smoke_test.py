"""Browser smoke test for the PWA UI and media flow.

This sandbox blocks Chromium navigation to local/network URLs. The test therefore
loads the real HTML/CSS/JS into about:blank and supplies a small in-memory IndexedDB
shim. Audio decoding/playback still uses Chromium's real HTMLAudioElement.
"""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HTML = (ROOT / 'index.html').read_text(encoding='utf-8')
CSS = (ROOT / 'styles.css').read_text(encoding='utf-8')
JS = (ROOT / 'app.js').read_text(encoding='utf-8')
HTML = HTML.replace('<link rel="manifest" href="./manifest.webmanifest">', '')
HTML = HTML.replace('<link rel="icon" href="./icons/icon-192.png">', '')
HTML = HTML.replace('<link rel="apple-touch-icon" href="./icons/apple-touch-icon.png">', '')
HTML = HTML.replace('<link rel="stylesheet" href="./styles.css">', f'<style>{CSS}</style>')
HTML = HTML.replace('<script src="./app.js" defer></script>', '')

IDB_SHIM = r"""
(() => {
  const databases = new Map();
  function asyncRequest(tx, action) {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      try { req.result = action(); req.onsuccess?.({ target: req }); tx.oncomplete?.(); }
      catch (error) { req.error = error; req.onerror?.({ target: req }); tx.onabort?.(); }
    });
    return req;
  }
  function makeStore(db, name, tx) {
    const records = db.stores.get(name);
    return {
      add(value) { return asyncRequest(tx, () => { if (records.has(value.id)) throw new Error('ConstraintError'); records.set(value.id, structuredClone(value)); return value.id; }); },
      put(value) { return asyncRequest(tx, () => { records.set(value.id, structuredClone(value)); return value.id; }); },
      get(key) { return asyncRequest(tx, () => records.has(key) ? structuredClone(records.get(key)) : undefined); },
      getAll() { return asyncRequest(tx, () => [...records.values()].map(v => structuredClone(v))); },
      delete(key) { return asyncRequest(tx, () => records.delete(key)); },
      createIndex() {},
      openCursor() {
        const req = { result: null, error: null, onsuccess: null, onerror: null };
        const values = [...records.values()]; let index = 0;
        const step = () => queueMicrotask(() => {
          if (index >= values.length) { req.result = null; req.onsuccess?.({ target: req }); tx.oncomplete?.(); return; }
          const cursor = { value: structuredClone(values[index]), continue() { index++; step(); } };
          req.result = cursor; req.onsuccess?.({ target: req });
        });
        step(); return req;
      }
    };
  }
  function makeDb(name) {
    const stores = new Map();
    return {
      name, stores,
      objectStoreNames: { contains: (n) => stores.has(n) },
      createObjectStore(n) { stores.set(n, new Map()); return { createIndex() {} }; },
      transaction(storeName) {
        const tx = { oncomplete: null, onabort: null, onerror: null, objectStore(n) { return makeStore(this.db, n, this); }, db: this };
        if (!stores.has(storeName)) throw new Error('NotFoundError');
        return tx;
      }
    };
  }
  Object.defineProperty(window, 'indexedDB', { configurable: true, value: {
    open(name) {
      const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      queueMicrotask(() => {
        let db = databases.get(name);
        const fresh = !db;
        if (!db) { db = makeDb(name); databases.set(name, db); }
        req.result = db;
        if (fresh) req.onupgradeneeded?.({ target: req });
        req.onsuccess?.({ target: req });
      });
      return req;
    }
  }});
})();
"""

report = []
errors = []
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path='/usr/bin/chromium', args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    page.set_content(HTML, wait_until='domcontentloaded')
    page.evaluate(IDB_SHIM)
    page.add_script_tag(content=JS)
    page.wait_for_selector('.tabs')
    page.wait_for_function("document.querySelector('#trackCount').textContent === '0'")
    report.append('PASS: real app HTML/CSS/JS initializes in Chromium')

    page.locator('#fileInput').set_input_files([
        str(ROOT / 'tests' / 'test-one.mp3'),
        str(ROOT / 'tests' / 'test-two.mp3')
    ])
    try:
        page.wait_for_function("document.querySelectorAll('.track-row').length === 2", timeout=15000)
    except Exception:
        print('DEBUG count=', page.locator('#trackCount').inner_text(), 'toast=', page.locator('#toast').inner_text(), 'body=', page.locator('body').inner_text()[:1000], 'errors=', errors)
        raise
    titles = page.locator('.track-info strong').all_text_contents()
    assert 'Test Track One' in titles and 'Test Track Two' in titles, titles
    report.append('PASS: imports two MP3 fixtures and reads ID3 title tags')

    page.locator('[data-action="select-track"]').first.click()
    page.wait_for_function("document.querySelector('#audio').src.startsWith('blob:')", timeout=5000)
    page.locator('[data-view="player"]').click()
    page.locator('[data-action="toggle-play"]').click()
    page.wait_for_function("document.querySelector('#audio').paused === false", timeout=5000)
    page.wait_for_function("document.querySelector('#audio').currentTime > 0.35", timeout=5000)
    report.append('PASS: HTMLAudioElement decodes MP3 and playback time advances')

    page.locator('[data-action="toggle-play"]').click()
    page.wait_for_function("document.querySelector('#audio').paused === true", timeout=5000)
    report.append('PASS: pause control pauses audio')
    media_title = page.evaluate("navigator.mediaSession?.metadata?.title || null")
    assert media_title == 'Test Track One', media_title
    report.append('PASS: Media Session metadata is populated for the selected track')

    # Verify shuffle and repeat controls cycle through their states.
    page.locator('[data-action="toggle-shuffle"]').click()
    assert 'toggled' in page.locator('[data-action="toggle-shuffle"]').get_attribute('class')
    page.locator('[data-action="toggle-repeat"]').click()
    assert page.locator('[data-action="toggle-repeat"]').get_attribute('title') == 'Lặp playlist'
    page.locator('[data-action="toggle-repeat"]').click()
    assert page.locator('[data-action="toggle-repeat"]').get_attribute('title') == 'Lặp một bài'
    page.locator('[data-action="toggle-repeat"]').click()
    page.locator('[data-action="toggle-shuffle"]').click()  # Return shuffle to sequential order.
    report.append('PASS: Shuffle and Repeat controls change state')

    # Move near the end and verify preloaded automatic next-track in Chromium.
    page.locator('[data-action="toggle-play"]').click()
    page.wait_for_function("document.querySelector('#audio').paused === false", timeout=5000)
    page.evaluate("document.querySelector('#audio').currentTime = Math.max(0, document.querySelector('#audio').duration - 0.22)")
    page.wait_for_function("document.querySelector('#dockTitle').textContent === 'Test Track Two' && document.querySelector('#audio').paused === false", timeout=7000)
    report.append('PASS: preloaded playlist queue auto-advances to the next MP3 in Chromium')
    page.locator('[data-action="toggle-play"]').click()
    page.wait_for_function("document.querySelector('#audio').paused === true", timeout=5000)

    page.locator('[data-view="playlists"]').click()
    page.locator('[data-action="create-playlist"]').click()
    page.locator('input[name="playlistName"]').fill('Test Playlist')
    page.locator('#playlistNameForm button[type="submit"]').click()
    page.wait_for_selector('[data-action="open-playlist"]')
    page.locator('[data-action="open-playlist"]').click()
    page.locator('[data-action="add-songs"]').click()
    page.locator('#addTracksForm input[name="trackIds"]').nth(0).check()
    page.locator('#addTracksForm input[name="trackIds"]').nth(1).check()
    page.locator('#addTracksForm button[type="submit"]').click()
    page.wait_for_function("document.querySelectorAll('.track-row').length === 2")
    report.append('PASS: creates playlist and adds/removes items through UI')

    page.locator('[data-action="remove-from-playlist"]').first.click()
    page.wait_for_function("document.querySelectorAll('.track-row').length === 1")
    report.append('PASS: removes a track from a playlist without deleting the library file')

    page.locator('[data-action="add-songs"]').click()
    page.locator('#addTracksForm input[name="trackIds"]').nth(0).check()
    page.locator('#addTracksForm button[type="submit"]').click()
    page.wait_for_function("document.querySelectorAll('.track-row').length === 2")
    report.append('PASS: re-adds track to playlist')

    # Adding one song from the library must preserve songs already in the playlist.
    page.locator('[data-view="library"]').click()
    page.locator('[data-action="add-track-to-playlist"]').first.click()
    page.locator('#addTracksForm button[type="submit"]').click()
    page.locator('[data-view="playlists"]').click()
    page.wait_for_function("document.querySelectorAll('.track-row').length === 2")
    report.append('PASS: adding a track preserves existing playlist entries')

    page.locator('[data-view="library"]').click()
    page.locator('#searchInput').fill('Test Track Two')
    page.wait_for_function("document.querySelectorAll('.track-row').length === 1")
    report.append('PASS: library search filters track list')

    media_session = page.evaluate("({supported: !!navigator.mediaSession, audioSession: !!navigator.audioSession})")
    report.append('INFO: Chromium media API support: ' + json.dumps(media_session))

    # Mobile viewport smoke test: ensure no horizontal overflow.
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_timeout(150)
    dimensions = page.evaluate("({viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth})")
    assert dimensions['content'] <= dimensions['viewport'] + 1, dimensions
    report.append('PASS: 390px mobile layout has no horizontal overflow')
    browser.close()

if errors:
    report.append('FAIL: browser errors: ' + ' | '.join(errors))
    print('\n'.join(report))
    raise SystemExit(1)

print('\n'.join(report))
print('RESULT: ALL BROWSER SMOKE TESTS PASSED')
