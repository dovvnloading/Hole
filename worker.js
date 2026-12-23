'use strict';

// The visible canvas stays on the main thread. Only completed frames
// cross this boundary, so a slow shader never queues a history of drags.
importScripts('field.js?v=2', 'optics.js?v=3', 'renderer.js?v=3');
const surface = new OffscreenCanvas(1, 1);
let renderer;
surface.addEventListener('webglcontextlost', () => postMessage({type:'fallback'}));

self.onmessage = async ({data}) => {
  try {
    if (data.type === 'init') {
      renderer = makeRenderer(surface, data.field);
      if (!renderer) return postMessage({type:'fallback'});
      postMessage({type:'ready', software:renderer.software, max:renderer.max});
      return;
    }
    renderer.draw(data.w, data.h, data.scene);
    if (data.type === 'photo') {
      const blob = await surface.convertToBlob({type:'image/png'});
      postMessage({type:'photo', blob});
    } else {
      const frame = surface.transferToImageBitmap();
      postMessage({type:'frame', frame}, [frame]);
    }
  } catch (error) {
    if (data.type === 'photo') postMessage({type:'photo', blob:null});
    else postMessage({type:'fallback', reason:String(error)});
  }
};
