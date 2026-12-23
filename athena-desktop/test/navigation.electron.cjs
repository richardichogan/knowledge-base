const assert = require('node:assert/strict');
const { once } = require('node:events');
const { app, BrowserWindow, Menu, session, shell } = require('electron');

const origin = 'https://athena.example.com';
const registration = 'https://mysignins.microsoft.com/api/post/registerSsprMethods';
const external = [];
const requests = [];
let timer;

shell.openExternal = async (url) => { external.push(url); };
process.env.ATHENA_URL = origin;

async function run() {
  assert.ok(process.env.ATHENA_NAVIGATION_PROFILE, 'Run through test/run-navigation.cjs');
  app.setPath('userData', process.env.ATHENA_NAVIGATION_PROFILE);
  await app.whenReady();
  await session.defaultSession.protocol.handle('https', async (request) => {
    requests.push({ url: request.url, method: request.method, body: await request.text() });
    return new Response('<!doctype html><title>Sign-in fixture</title>', {
      headers: { 'Content-Type': 'text/html' },
    });
  });
  const created = once(app, 'browser-window-created');
  require('../build/src/main.js');
  const [, main] = await created;
  const startedInChat = process.argv.includes('--chat');
  const initialUrl = startedInChat ? `${origin}/chat` : `${origin}/`;
  if (main.webContents.isLoading() || main.webContents.getURL() !== initialUrl) {
    await once(main.webContents, 'did-finish-load');
  }
  assert.equal(main.webContents.getURL(), initialUrl);
  const childCreated = once(main.webContents, 'did-create-window');
  await main.webContents.executeJavaScript(`window.open('about:blank', 'signin'); void 0;`);
  const [child] = await childCreated;
  if (child.webContents.isLoading()) await once(child.webContents, 'did-finish-load');
  const signIn = once(child.webContents, 'did-finish-load');
  await child.webContents.executeJavaScript(`location.href = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize';`);
  await signIn;
  const submitted = once(child.webContents, 'did-finish-load');
  await child.webContents.executeJavaScript(`
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = ${JSON.stringify(registration)};
    const input = document.createElement('input');
    input.name = 'registration';
    input.value = 'preserve-this-body';
    form.append(input);
    document.body.append(form);
    form.submit();
  `);
  await submitted;
  const post = requests.find((request) => request.url === registration);
  assert.ok(post, 'Security registration must reach the Electron sign-in window');
  assert.equal(post.method, 'POST');
  assert.equal(post.body, 'registration=preserve-this-body');
  assert.deepEqual(external, [], 'Sign-in must not be handed off to the system browser');
  assert.equal(await child.webContents.executeJavaScript('typeof window.athenaDesktop'), 'undefined');
  const callback = once(child.webContents, 'did-finish-load');
  await child.webContents.executeJavaScript(`location.href = ${JSON.stringify(`${origin}/signin-callback`)};`);
  await callback;
  assert.equal(await child.webContents.executeJavaScript('window.opener !== null'), true);
  console.log('PASS: Microsoft registration preserves POST body, file isolation, and sign-in opener/callback');
  child.destroy();

  const menu = Menu.getApplicationMenu();
  assert.ok(menu);
  assert.equal(menu.getMenuItemById('open-chat'), null, 'There is no separate chat window');
  assert.equal(main.isMenuBarVisible(), true);
  assert.equal(await main.webContents.executeJavaScript('typeof window.athenaDesktop.readText'), 'function');
  await main.webContents.executeJavaScript(`
    window.openedChats = [];
    window.athenaDesktop.onOpenChat((path) => { window.openedChats.push(path); });
    window.unsavedDraft = 'keep this draft';
  `);
  const mainId = main.id;
  app.emit('second-instance', {}, ['Athena.exe', '--chat']);
  app.emit('second-instance', {}, ['Athena.exe']);
  menu.getMenuItemById('open-workspace').click();
  main.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'C', modifiers: ['control', 'shift'] });
  await new Promise((resolve) => { setTimeout(resolve, 200); });
  assert.equal(BrowserWindow.getAllWindows().length, 1, 'Chat and repeated launches use the existing window');
  assert.equal(main.id, mainId);
  assert.equal(main.webContents.getURL(), initialUrl);
  assert.deepEqual(await main.webContents.executeJavaScript('window.openedChats'), ['/chat', '/chat'], 'Old chat shortcuts and Ctrl+Shift+C open the floating chat');
  assert.equal(await main.webContents.executeJavaScript('window.unsavedDraft'), 'keep this draft');
  main.destroy();
  const reopened = once(app, 'browser-window-created');
  app.emit('second-instance', {}, ['Athena.exe', '--chat']);
  const [, recreated] = await reopened;
  if (recreated.webContents.isLoading()) await once(recreated.webContents, 'did-finish-load');
  assert.equal(recreated.webContents.getURL(), `${origin}/chat`, 'With no window open, chat opens Athena on /chat, which shows the floating chat');
  console.log(`PASS: ${startedInChat ? 'chat' : 'workspace'} launch, single window, menu/shortcut/old chat shortcut routing, and draft preservation`);
}

timer = setTimeout(() => {
  console.error('FAIL: Electron navigation regression timed out');
  app.exit(1);
}, 30000);

run().then(() => {
  clearTimeout(timer);
  app.removeAllListeners('window-all-closed');
  for (const window of BrowserWindow.getAllWindows()) window.destroy();
  app.exit(0);
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
