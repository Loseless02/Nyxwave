// Ticks even when the window is in the background (main-thread timers get throttled).
let id = null;
onmessage = (e) => {
  if (e.data === 'start' && id === null) id = setInterval(() => postMessage(0), 25);
  else if (e.data === 'stop') { clearInterval(id); id = null; }
};
