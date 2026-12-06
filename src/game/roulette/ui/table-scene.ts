import * as three from 'three';
import { betPosition, redPockets } from '../bets';
import { focusOnWheel, pocketAngle, wheelMotion, wheelPockets } from './wheel-motion';
import type { RouletteView } from './match-view';

export type TableFrame = { view: RouletteView; now: () => number };

const wheelX = -2.15;
const wheelZ = -0.65;
const brass = 0xb58843;

function point(angle: number, radius: number, y: number) {
  return new three.Vector3(Math.cos(angle) * radius, y, -Math.sin(angle) * radius);
}

function ring(inner: number, outer: number, start = 0, arc = Math.PI * 2) {
  const geometry = new three.RingGeometry(inner, outer, arc < 1 ? 6 : 100, 1, start, arc);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

function cylinder(radius: number, height: number, segments = 72) {
  return new three.CylinderGeometry(radius, radius, height, segments);
}

function textTexture(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  draw(context);
  const map = new three.CanvasTexture(canvas);
  map.colorSpace = three.SRGBColorSpace;
  return map;
}

function boardSurface() {
  return textTexture(768, 320, ctx => {
    const felt = ctx.createLinearGradient(0, 0, 768, 320);
    felt.addColorStop(0, '#102d24');
    felt.addColorStop(0.5, '#285740');
    felt.addColorStop(1, '#153a2c');
    ctx.fillStyle = felt;
    ctx.fillRect(0, 0, 768, 320);
    ctx.strokeStyle = '#c9ac68';
    ctx.font = '600 24px serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let number = 1; number <= 36; number += 1) {
      const x = 48 + Math.floor((number - 1) / 3) * 52;
      const y = 30 + (2 - (number - 1) % 3) * 56;
      ctx.fillStyle = redPockets.some(red => red === number) ? '#8b302a' : '#192522';
      ctx.fillRect(x, y, 52, 56);
      ctx.strokeRect(x, y, 52, 56);
      ctx.fillStyle = '#f5e5bd';
      ctx.fillText(String(number), x + 26, y + 28);
    }
    ctx.strokeRect(8, 30, 40, 168);
    ctx.fillText('0', 28, 114);
    for (let row = 0; row < 3; row += 1) {
      ctx.strokeRect(672, 30 + row * 56, 52, 56);
      ctx.fillText('2:1', 698, 58 + row * 56);
    }
    const rows = [['1–12', '13–24', '25–36'], ['1–18', 'EVEN', 'RED', 'BLACK', 'ODD', '19–36']];
    rows.forEach((labels, row) => labels.forEach((label, index) => {
      const width = 624 / labels.length;
      const x = 48 + index * width;
      const y = 198 + row * 45;
      ctx.strokeRect(x, y, width, 45);
      ctx.fillText(label, x + width / 2, y + 22);
    }));
  });
}

function wagerPosition(bet: NonNullable<ReturnType<typeof betPosition>>, seat: number) {
  const first = bet.pockets[0] ?? 0;
  const tail = ['low', 'even', 'red', 'black', 'odd', 'high'].indexOf(bet.kind);
  let x = 28;
  let y = 114;
  if (bet.kind === 'column') {
    x = 698;
    y = 58 + (3 - first) * 56;
  } else if (bet.kind === 'dozen') {
    x = 152 + Math.floor(first / 12) * 208;
    y = 220.5;
  } else if (tail !== -1) {
    x = 100 + tail * 104;
    y = 265.5;
  } else if (bet.pockets.some(pocket => pocket !== 0)) {
    const points = bet.pockets.map(pocket => pocket === 0 ? [28, 114] : [
      74 + Math.floor((pocket - 1) / 3) * 52,
      58 + (2 - (pocket - 1) % 3) * 56,
    ]);
    x = points.reduce((total, point) => total + (point[0] ?? 0), 0) / points.length;
    y = points.reduce((total, point) => total + (point[1] ?? 0), 0) / points.length;
  }
  return new three.Vector3(1.85 + (x / 768 - 0.5) * 4.55 + (seat % 4) * 0.04,
    0.002 + Math.floor(seat / 4) * 0.025, -0.63 + (y / 320 - 0.5) * 2.3 + (seat % 4) * 0.026);
}

async function makeBounce() {
  const { default: rapier } = await import('@dimforge/rapier3d-compat');
  await rapier.init();
  const world = new rapier.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 120;
  try {
    world.createCollider(rapier.ColliderDesc.cuboid(2, 0.02, 2).setTranslation(0, -0.02, 0).setRestitution(0.7));
    const ball = world.createRigidBody(rapier.RigidBodyDesc.dynamic().setTranslation(0, 0.23, 0));
    world.createCollider(rapier.ColliderDesc.ball(0.055).setRestitution(0.84), ball);
    const samples: number[] = [];
    for (let step = 0; step <= 120; step += 1) {
      const progress = step / 120;
      samples.push(Math.max(0, ball.translation().y - 0.055) * Math.sin(Math.PI * progress));
      world.step();
    }
    return samples;
  } finally {
    world.free();
  }
}

export async function makeTableScene(host: HTMLElement, read: () => TableFrame) {
  const bounce = await makeBounce();
  const scene = new three.Scene();
  const renderer = new three.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(1.75, devicePixelRatio));
  renderer.outputColorSpace = three.SRGBColorSpace;
  renderer.toneMapping = three.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.45;
  host.append(renderer.domElement);
  const camera = new three.PerspectiveCamera(40, 1, 0.1, 50);
  camera.position.set(0, 3.6, 6.6);
  const look = new three.Vector3();
  const gold = new three.MeshStandardMaterial({ color: brass, metalness: 0.42, roughness: 0.37 });
  const wood = new three.MeshStandardMaterial({ color: 0x332018, roughness: 0.36 });
  const felt = new three.MeshStandardMaterial({ color: 0x173d30, roughness: 0.92 });
  const pocketColors = new Map([
    ['red', new three.MeshStandardMaterial({ color: 0x8e252b, roughness: 0.7 })],
    ['black', new three.MeshStandardMaterial({ color: 0x171c21, roughness: 0.72 })],
    ['green', new three.MeshStandardMaterial({ color: 0x1a593c, roughness: 0.68 })],
  ]);
  function mesh(geometry: three.BufferGeometry, material: three.Material, parent: three.Object3D, x = 0, y = 0, z = 0) {
    const result = new three.Mesh(geometry, material);
    parent.add(result);
    result.position.set(x, y, z);
    return result;
  }

  scene.add(new three.HemisphereLight(0xffe1bb, 0x263c33, 2.1));
  const key = new three.PointLight(0xffd095, 65, 18, 1.5);
  key.position.set(-2, 4, 0);
  scene.add(key);
  const fill = new three.DirectionalLight(0xffecd4, 2.2);
  fill.position.set(4, 5, 2);
  scene.add(fill);
  mesh(new three.BoxGeometry(9.1, 0.28, 4.8), wood, scene, 0, -0.23, -0.45);
  mesh(new three.BoxGeometry(8.85, 0.13, 4.62), gold, scene, 0, -0.14, -0.45);
  mesh(new three.BoxGeometry(8.65, 0.10, 4.46), felt, scene, 0, -0.08, -0.45);
  const boardGeometry = new three.PlaneGeometry(4.55, 2.3);
  boardGeometry.rotateX(-Math.PI / 2);
  const board = new three.MeshBasicMaterial({ map: boardSurface(), color: 0xf4e6c7 });
  mesh(boardGeometry, board, scene, 1.85, -0.023, -0.63);

  const stand = new three.Group();
  const wheel = new three.Group();
  stand.position.set(wheelX, 0, wheelZ);
  scene.add(stand);
  stand.add(wheel);
  mesh(cylinder(1.7, 0.23), wood, stand, 0, -0.005);
  for (const [inner, outer, height] of [[1.58, 1.69, 0.21], [1.44, 1.48, 0.205], [0.82, 0.87, 0.17]] as const) {
    mesh(ring(inner, outer), gold, stand, 0, height);
  }
  mesh(ring(1.43, 1.61), wood, stand, 0, 0.198);
  mesh(cylinder(0.86, 0.13), wood, wheel, 0, 0.11);
  mesh(new three.ConeGeometry(0.3, 0.15, 24), gold, wheel, 0, 0.23);
  const slice = pocketAngle(1);
  wheelPockets.forEach((number, index) => {
    const color = number === 0 ? 'green' : redPockets.some(red => red === number) ? 'red' : 'black';
    const material = pocketColors.get(color);
    if (!material) return;
    const angle = pocketAngle(index);
    mesh(ring(0.87, 1.43, angle - slice / 2 + 0.012, slice - 0.024), material, wheel, 0, 0.15);
    mesh(ring(0.88, 1.34, angle - slice / 2, 0.008), gold, wheel, 0, 0.161);
    const numberMap = textTexture(64, 64, ctx => {
      ctx.font = 'bold 34px serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffebc4';
      ctx.fillText(String(number), 32, 32);
    });
    const labelGeometry = new three.PlaneGeometry(0.18, 0.18);
    labelGeometry.rotateX(-Math.PI / 2);
    const marker = point(angle, 1.29, 0.158);
    mesh(labelGeometry, new three.MeshBasicMaterial({ map: numberMap, transparent: true }), wheel, marker.x, marker.y, marker.z)
      .rotation.y = angle - Math.PI / 2;
  });
  const ball = mesh(new three.SphereGeometry(0.062, 20, 16),
    new three.MeshStandardMaterial({ color: 0xfff4de, metalness: 0.16, roughness: 0.22 }), stand);

  const chipGeometry = cylinder(0.055, 0.023, 20);
  const palette = [0xc2524d, 0x4f8cc8, 0x48ad86, 0xc49a40, 0x9d77bf, 0x75c6cc, 0xca79a7, 0x999daa];
  const chipMaterials = palette.map(color => new three.MeshStandardMaterial({ color, roughness: 0.53 }));
  const chips = new Map<string, { piece: three.Mesh; from: three.Vector3; target: three.Vector3; started: number }>();
  const chipPositions = new Map<string, three.Vector3>();
  let lastView: RouletteView | undefined;

  function updateChips(view: RouletteView, now: number) {
    const active = new Set<string>();
    const record = view.history.at(-1);
    const paying = record?.turn === view.turn && view.phase !== 'discussion' && view.phase !== 'voting' && view.phase !== 'expulsion';
    view.players.forEach((player, index) => {
      const home = new three.Vector3(-3 + index * 0.8, 0.06, 1.72);
      for (const [id] of player.bets) {
        const position = betPosition(id);
        if (!position) continue;
        const key = `${view.turn}:${player.id}:${id}`;
        if (view.phase === 'discussion' || view.phase === 'voting' || view.phase === 'expulsion') continue;
        active.add(key);
        const wager = wagerPosition(position, index);
        const target = paying ? (record?.pocket !== undefined && position.pockets.includes(record.pocket)
          ? home : new three.Vector3(-0.6, 0.05, -1.95)) : wager;
        const old = chips.get(key);
        if (old?.target.equals(target)) continue;
        const material = chipMaterials[index];
        if (!material) continue;
        const piece = old?.piece ?? mesh(chipGeometry, material, scene);
        const from = chipPositions.get(key)?.clone() ?? (paying ? wager : home);
        const started = paying ? view.phaseStartedAt : lastView ? now : now - view.settings.chipMs;
        chips.set(key, { piece, from, target, started });
      }
    });
    for (const [key, chip] of chips) {
      if (active.has(key)) continue;
      const returned = chip.target.z === 1.72 || chip.target.z === -1.95;
      if (!returned && view.phase === 'betting' && key.startsWith(`${view.turn}:`)) {
        const playerIndex = view.players.findIndex(player => key.startsWith(`${view.turn}:${player.id}:`));
        const from = chipPositions.get(key)?.clone() ?? chip.target;
        chips.set(key, { ...chip, from, target: new three.Vector3(-3 + playerIndex * 0.8, 0.06, 1.72), started: now });
      } else if (!returned || now - chip.started >= view.settings.chipMs) {
        scene.remove(chip.piece);
        chips.delete(key);
        chipPositions.delete(key);
      }
    }
  }

  const resize = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = host;
    if (width === 0 || height === 0) return;
    const aspect = width / height;
    camera.zoom = Math.min(1, aspect / 2);
    // Keep the table above the controls when the viewport is tall.
    const verticalOffset = Math.round(height * Math.min(0.12, Math.max(0, (1.2 - aspect) * 0.18)));
    camera.setViewOffset(width, height, 0, verticalOffset, width, height);
    renderer.setPixelRatio(Math.min(1.75, devicePixelRatio));
    renderer.setSize(width, height, false);
  });
  resize.observe(host);
  let raf = 0;
  let wheelFocus = 0;
  function render() {
    const { view, now: getNow } = read();
    const now = getNow();
    const elapsed = Math.max(0, now - view.phaseStartedAt);
    const motion = wheelMotion(view.phase, view.turn, elapsed, view.settings.spinMs, view.settings.landingMs, view.outcome);
    wheel.rotation.y = motion.rotation;
    ball.visible = view.phase === 'spinning' || view.outcome !== null;
    const bounced = view.phase === 'landing' ? bounce[Math.floor(motion.bounce * 120)] ?? 0 : 0;
    ball.position.copy(point(motion.angle, motion.radius, motion.height + bounced));
    const focused = focusOnWheel(view.phase);
    const amount = Math.min(1, elapsed / view.settings.cameraMs);
    const smooth = amount * amount * (3 - 2 * amount);
    if (view.phase === 'dealer') wheelFocus = smooth;
    else if (focused) wheelFocus = 1;
    else if (view.phase === 'discussion') wheelFocus = 1 - smooth;
    else wheelFocus = 0;
    look.set(1.25 - wheelFocus * 2.85, 0, -0.58);
    camera.lookAt(look);
    if (lastView !== view) {
      updateChips(view, now);
      lastView = view;
    }
    for (const [id, chip] of chips) {
      const fraction = Math.min(1, Math.max(0, (now - chip.started) / view.settings.chipMs));
      chip.piece.position.lerpVectors(chip.from, chip.target, fraction);
      chip.piece.position.y += Math.sin(Math.PI * fraction) * 0.22;
      chipPositions.set(id, chip.piece.position);
      if (fraction === 1 && view.phase === 'betting' && chip.target.z === 1.72) {
        scene.remove(chip.piece);
        chips.delete(id);
        chipPositions.delete(id);
      }
    }
    renderer.render(scene, camera);
    raf = requestAnimationFrame(render);
  }
  raf = requestAnimationFrame(render);
  return () => {
    cancelAnimationFrame(raf);
    resize.disconnect();
    const geometries = new Set<three.BufferGeometry>([chipGeometry]);
    const materials = new Set<three.Material>(chipMaterials);
    scene.traverse(object => {
      if (!(object instanceof three.Mesh)) return;
      geometries.add(object.geometry);
      if (object.material instanceof three.Material) materials.add(object.material);
    });
    geometries.forEach(geometry => geometry.dispose());
    materials.forEach(material => {
      if ((material instanceof three.MeshBasicMaterial || material instanceof three.MeshStandardMaterial) && material.map) {
        material.map.dispose();
      }
      material.dispose();
    });
    renderer.dispose();
    renderer.domElement.remove();
  };
}
