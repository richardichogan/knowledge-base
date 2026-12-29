// Shows the chosen camera so the presenter can see the shot. The window is hidden from screen capture.
const params = new URLSearchParams(location.search);
const video = document.getElementById('video');
const message = document.getElementById('message');
document.body.classList.toggle('live', params.get('live') === '1');
document.getElementById('badge').textContent = params.get('live') === '1' ? 'Recording' : 'Camera preview';
document.getElementById('close').addEventListener('click', () => { window.close(); });

navigator.mediaDevices.getUserMedia({
  video: { deviceId: { exact: params.get('device') || '' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
  audio: false,
}).then(stream => {
  video.srcObject = stream;
  window.addEventListener('beforeunload', () => { stream.getTracks().forEach(t => t.stop()); });
}).catch(error => {
  message.hidden = false;
  message.textContent = error && error.name === 'NotReadableError'
    ? 'The camera is in use by another app.'
    : 'The camera could not be shown.';
});
