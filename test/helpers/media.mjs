// Stand-in for YouTube Music's <video> element, as far as the session uses it.
export function fakeVideo({ paused = false, duration = 200, currentTime = 0, playbackRate = 1 } = {}) {
  return {
    nodeName: 'VIDEO',
    paused,
    duration,
    currentTime,
    playbackRate,
    pauses: 0,
    plays: 0,
    pause() {
      this.paused = true;
      this.pauses += 1;
    },
    play() {
      this.paused = false;
      this.plays += 1;
      return Promise.resolve();
    },
  };
}
