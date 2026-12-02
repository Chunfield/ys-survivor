import { boundsOf, TARGET, RESIDENT } from './world.mjs';

export function makeMinimap(canvas, surfaces, inRing, showResident = false) {
  const W = 284, H = 212;
  const bounds = boundsOf(surfaces);
  const scale = Math.min((W - 24) / (bounds.right - bounds.left), (H - 24) / (bounds.front - bounds.back));
  const cx = (bounds.left + bounds.right) / 2, cz = (bounds.front + bounds.back) / 2;
  const px = x => W / 2 + (x-cx)*scale, pz = z => H / 2 + (z-cz)*scale;
  const base = document.createElement('canvas');
  base.width = canvas.width = W; base.height = canvas.height = H;
  const ctx = base.getContext('2d');
  ctx.fillStyle = '#3a666e'; ctx.fillRect(0,0,W,H);
  const colors = { quay:'#9aa69c', jetty:'#b19877', pier:'#b19877', bridge:'#d4bb85', container:'#be795a', ramp:'#829691', crate:'#caa878', arena:'#668d84', cargoStep:'#8ab4b4', cargoHigh:'#d5a571', pontoon:'#acba96' };
  for (const s of surfaces) {
    const x=px(s.x0), z=pz(s.z0), w=(s.x1-s.x0)*scale, h=(s.z1-s.z0)*scale;
    ctx.fillStyle = colors[s.kind]; ctx.fillRect(x,z,w,h);
    ctx.strokeStyle = s.kind === 'arena' ? '#efd19a' : '#596b63'; ctx.lineWidth = 1.8; ctx.strokeRect(x,z,w,h);
  }
  if (!inRing) {
    ctx.fillStyle = '#97563f'; ctx.fillRect(px(TARGET.x)-4,pz(TARGET.z)-4,8,8);
  }
  if (showResident) {
    ctx.save(); ctx.translate(px(RESIDENT.x),pz(RESIDENT.z)); ctx.rotate(Math.PI/4);
    ctx.fillStyle = '#cee0a8'; ctx.fillRect(-4,-4,8,8); ctx.restore();
  }
  const ink = canvas.getContext('2d');
  return (player, angle, items, peers = []) => {
    ink.drawImage(base,0,0);
    for (const item of items) {
      if (item.state !== 'ground') continue;
      const {x,z} = item.marker.position;
      if (item.kind === 'jetpack') {
        const cx = px(x), cy = pz(z);
        ink.fillStyle = '#603b2c'; ink.fillRect(cx-5.5,cy-5,11,10);
        ink.fillStyle = '#ffab62'; ink.fillRect(cx-4,cy-3.5,3,7); ink.fillRect(cx+1,cy-3.5,3,7);
        continue;
      }
      if (item.kind === 'chair') {
        ink.beginPath(); ink.arc(px(x),pz(z),4.7,0,Math.PI*2); ink.fillStyle='#295659'; ink.fill();
        ink.strokeStyle='#9ff5df'; ink.lineWidth=2; ink.stroke();
        ink.fillStyle='#9ff5df'; ink.fillRect(px(x)-1.2,pz(z)-1.2,2.4,2.4); continue;
      }
      if (item.kind === 'drink') {
        ink.save(); ink.translate(px(x),pz(z)); ink.rotate(Math.PI/4);
        ink.fillStyle='#dbff70'; ink.fillRect(-4,-4,8,8);
        ink.strokeStyle='#325744'; ink.lineWidth=1.7; ink.strokeRect(-4,-4,8,8); ink.restore();
        continue;
      }
      ink.beginPath(); ink.arc(px(x),pz(z),3.8,0,Math.PI*2);
      ink.fillStyle = '#ffe0a0'; ink.fill(); ink.strokeStyle = '#856847'; ink.lineWidth = 1.4; ink.stroke();
    }
    for (const peer of peers) {
      if (peer.hp === 0) continue;
      ink.beginPath(); ink.arc(px(peer.x), pz(peer.z), 5, 0, Math.PI * 2);
      ink.fillStyle = peer.color; ink.fill(); ink.strokeStyle = '#284b45'; ink.lineWidth = 1.7; ink.stroke();
    }
    ink.save(); ink.translate(px(player.x),pz(player.z)); ink.rotate(-angle);
    ink.beginPath(); ink.moveTo(0,9); ink.lineTo(-6.4,-6); ink.lineTo(0,-3.4); ink.lineTo(6.4,-6); ink.closePath();
    ink.fillStyle = '#fff4d4'; ink.fill(); ink.strokeStyle = '#284b45'; ink.lineWidth = 2.3; ink.stroke(); ink.restore();
  };
}
