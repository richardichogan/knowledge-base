// Marks a screen or window being recorded. The window ignores the mouse and is hidden from screen capture.
const params = new URLSearchParams(location.search);
const live = params.get('live') === '1';
document.body.classList.toggle('live', live);
document.getElementById('tag').textContent = `${live ? 'Recording' : 'Will record'} · ${params.get('label') || 'Screen'}`;
