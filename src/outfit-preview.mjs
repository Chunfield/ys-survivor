import * as THREE from 'three';

const front = -0.18;
export async function makeOutfitPreview(canvas, loadDoll) {
  const doll = await loadDoll();
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0, 0);
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 14);
  camera.position.set(0, 1.54, 5.5);
  camera.lookAt(0, 1.055, 0);
  scene.add(new THREE.HemisphereLight(0xfff5df, 0xbacbc5, 1.7));
  const key = new THREE.DirectionalLight(0xffefcf, 1.85), rim = new THREE.DirectionalLight(0xc7f2e8, 1.3);
  key.position.set(-2.5, 4, 3.5); rim.position.set(1.8, 2, -2.7);
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.69, 0.71, 0.07, 48),
    new THREE.MeshStandardMaterial({ color: 0x759087, roughness: 0.9 }));
  plinth.position.y = -0.04;
  const inlay = new THREE.Mesh(new THREE.RingGeometry(0.625, 0.636, 48),
    new THREE.MeshBasicMaterial({ color: 0xb1b094 }));
  inlay.rotation.x = -Math.PI / 2;
  inlay.position.y = -0.004;
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 40),
    new THREE.MeshBasicMaterial({ color: 0x506865, transparent: true, opacity: 0.43, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -0.003;
  shadow.scale.set(0.43, 0.175, 1);
  scene.add(key, rim, plinth, inlay, shadow, doll.root);
  doll.tick({ x: 0, z: 0, grounded: true }, 0, front, 0, 0, 'fist', null);

  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let active = false, frame = 0, yaw = front, targetYaw = front;
  let width = 0, height = 0, lastTime = 0, pointer = null, lastX = 0;
  function invalidate() {
    if (active && !frame) frame = requestAnimationFrame(draw);
  }
  function draw(now) {
    frame = 0;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!active || !w || !h) return;
    if (w !== width || h !== height) {
      width = w; height = h;
      renderer.setSize(w, h, false);
    }
    const aspect = w / h, halfHeight = Math.max(2.46, doll.outfit.previewFraming.minWidth / aspect) / 2;
    const halfWidth = halfHeight * aspect;
    if (camera.right !== halfWidth || camera.top !== halfHeight) {
      camera.top = halfHeight; camera.bottom = -halfHeight;
      camera.right = halfWidth; camera.left = -halfWidth;
      camera.updateProjectionMatrix();
    }
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    if (calm || Math.abs(targetYaw - yaw) < 0.003) yaw = targetYaw;
    else { yaw += (targetYaw - yaw) * (1 - Math.exp(-18 * dt)); invalidate(); }
    doll.root.rotation.y = yaw;
    renderer.render(scene, camera);
  }
  function viewAngle(back) {
    return front + (back ? Math.PI : doll.outfit.previewFraming.yawOffset);
  }
  function side(back) {
    const angle = viewAngle(back);
    targetYaw = yaw + Math.atan2(Math.sin(angle - yaw), Math.cos(angle - yaw));
    invalidate();
  }
  canvas.addEventListener('pointerdown', event => {
    if (!active || pointer !== null || event.button !== 0) return;
    pointer = event.pointerId; lastX = event.clientX; targetYaw = yaw;
    canvas.setPointerCapture(pointer);
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerId !== pointer) return;
    yaw += (event.clientX - lastX) * 0.016;
    targetYaw = yaw; lastX = event.clientX;
    invalidate();
  });
  function release(event) {
    if (event.pointerId === pointer) pointer = null;
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, release);
  new ResizeObserver(invalidate).observe(canvas);
  canvas.addEventListener('webglcontextrestored', invalidate);
  return {
    open(look, back) {
      active = true;
      doll.outfit.wear(look);
      yaw = targetYaw = viewAngle(back);
      invalidate();
    },
    wear(look) { doll.outfit.wear(look); invalidate(); },
    turn() { targetYaw += Math.PI; invalidate(); },
    side,
    close() {
      active = false;
      if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
      pointer = null;
      cancelAnimationFrame(frame); frame = 0;
    },
  };
}
