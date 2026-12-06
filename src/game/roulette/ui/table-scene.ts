import * as three from 'three';
import { betPosition, redPockets } from '../bets';
import { betBoard, betBoardPoint, betBoardTiles, betBoardTileSelected, pickBoardBet } from './bet-board';
import { pocketAngle, wheelMotion, wheelPockets } from './wheel-motion';
import { dealerSeat, rouletteWheel, tableCameraFov, tableCameraPose, tableCameraVerticalOffset } from './table-camera';
import type { RouletteView } from './match-view';

export type BoardSelection = {
  enabled: boolean;
  position: number | null;
  select: (position: number) => void;
};
export type TableFrame = { view: RouletteView; now: () => number; selection: BoardSelection };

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

function canvasTexture(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  const map = new three.CanvasTexture(canvas);
  map.colorSpace = three.SRGBColorSpace;
  return { context, map };
}

function textTexture(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void) {
  const { context, map } = canvasTexture(width, height);
  draw(context);
  return map;
}

function drawBetBoard(ctx: CanvasRenderingContext2D, position: number | null) {
  const { textureWidth, textureHeight } = betBoard;
  const felt = ctx.createLinearGradient(0, 0, textureWidth, textureHeight);
  felt.addColorStop(0, '#102d24');
  felt.addColorStop(0.5, '#285740');
  felt.addColorStop(1, '#153a2c');
  ctx.fillStyle = felt;
  ctx.fillRect(0, 0, textureWidth, textureHeight);
  ctx.font = '600 24px serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const selected = betPosition(position);
  for (const tile of betBoardTiles) {
    const { id, label, area: { x, y, width, height } } = tile;
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#c9ac68';
    if (id >= 1 && id <= 36) {
      ctx.fillStyle = redPockets.some(red => red === id) ? '#8b302a' : '#192522';
      ctx.fillRect(x, y, width, height);
    }
    ctx.strokeRect(x, y, width, height);
    if (selected && betBoardTileSelected(tile, selected)) {
      ctx.fillStyle = '#ffe08a55';
      ctx.fillRect(x, y, width, height);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#ffe08a';
      ctx.strokeRect(x + 2, y + 2, width - 4, height - 4);
    }
    ctx.fillStyle = '#f5e5bd';
    ctx.fillText(label, x + width / 2, y + height / 2);
  }
  const anchor = selected && betBoardPoint(selected.id);
  if (selected && anchor && !betBoardTiles.some(tile => tile.id === selected.id)) {
    ctx.beginPath();
    ctx.arc(anchor.x, anchor.y, 8, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fff0ba';
    ctx.stroke();
  }
}

function wagerPosition(anchor: { x: number; y: number }, seat: number) {
  const offset = (seat % 4 - 1.5) * 0.027;
  return new three.Vector3(
    betBoard.x + (anchor.x / betBoard.textureWidth - 0.5) * betBoard.width + offset,
    0.002 + Math.floor(seat / 4) * 0.025,
    betBoard.z + (anchor.y / betBoard.textureHeight - 0.5) * betBoard.depth + offset * 0.65,
  );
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
  const camera = new three.PerspectiveCamera(tableCameraFov, 1, 0.1, 100);
  let aspect = 1;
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
  const boardGeometry = new three.PlaneGeometry(betBoard.width, betBoard.depth);
  boardGeometry.rotateX(-Math.PI / 2);
  const { context: boardContext, map: boardMap } = canvasTexture(betBoard.textureWidth, betBoard.textureHeight);
  let highlighted: number | null = null;
  drawBetBoard(boardContext, highlighted);
  const boardMaterial = new three.MeshBasicMaterial({ map: boardMap, color: 0xf4e6c7 });
  const board = mesh(boardGeometry, boardMaterial, scene, betBoard.x, betBoard.y, betBoard.z);

  const raycaster = new three.Raycaster();
  const cursor = new three.Vector2();
  const canvas = renderer.domElement;
  function selectBoard(event: MouseEvent) {
    const { selection } = read();
    if (!selection.enabled || event.button !== 0) return;
    const { left, top, width, height } = canvas.getBoundingClientRect();
    if (width <= 0 || height <= 0) return;
    cursor.set(2 * (event.clientX - left) / width - 1, 1 - 2 * (event.clientY - top) / height);
    raycaster.setFromCamera(cursor, camera);
    const uv = raycaster.intersectObject(board, false)[0]?.uv;
    if (!uv) return;
    const position = pickBoardBet(uv.x * betBoard.textureWidth, (1 - uv.y) * betBoard.textureHeight);
    if (position !== undefined) selection.select(position);
  }
  canvas.addEventListener('click', selectBoard);

  const dealerSignMap = textTexture(384, 120, ctx => {
    ctx.fillStyle = '#211a13';
    ctx.fillRect(0, 0, 384, 120);
    ctx.strokeStyle = '#deb96e';
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, 372, 108);
    ctx.fillStyle = '#fff0c8';
    ctx.font = '600 56px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ディーラー席', 192, 60);
  });
  const dealerSign = mesh(new three.PlaneGeometry(dealerSeat.width, dealerSeat.height),
    new three.MeshBasicMaterial({ map: dealerSignMap }), scene, dealerSeat.x, dealerSeat.y, dealerSeat.z);

  const stand = new three.Group();
  const wheel = new three.Group();
  stand.position.set(rouletteWheel.x, 0, rouletteWheel.z);
  scene.add(stand);
  stand.add(wheel);
  mesh(cylinder(rouletteWheel.radius, 0.23), wood, stand, 0, -0.005);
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
        const anchor = betBoardPoint(id);
        if (!position || !anchor) continue;
        const key = `${view.turn}:${player.id}:${id}`;
        if (view.phase === 'discussion' || view.phase === 'voting' || view.phase === 'expulsion') continue;
        active.add(key);
        const wager = wagerPosition(anchor, index);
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
    aspect = width / height;
    camera.setViewOffset(width, height, 0, Math.round(height * tableCameraVerticalOffset), width, height);
    renderer.setPixelRatio(Math.min(1.75, devicePixelRatio));
    renderer.setSize(width, height, false);
  });
  resize.observe(host);
  let raf = 0;
  function render() {
    const { view, now: getNow, selection } = read();
    const now = getNow();
    const selected = view.phase === 'betting' ? selection.position : null;
    if (highlighted !== selected) {
      highlighted = selected;
      drawBetBoard(boardContext, selected);
      boardMap.needsUpdate = true;
    }
    const elapsed = Math.max(0, now - view.phaseStartedAt);
    const motion = wheelMotion(view.phase, view.turn, elapsed, view.settings.spinMs, view.settings.landingMs, view.outcome);
    wheel.rotation.y = motion.rotation;
    ball.visible = view.phase === 'spinning' || view.outcome !== null;
    const bounced = view.phase === 'landing' ? bounce[Math.floor(motion.bounce * 120)] ?? 0 : 0;
    ball.position.copy(point(motion.angle, motion.radius, motion.height + bounced));
    const pose = tableCameraPose(view.phase, view.turn, elapsed, view.settings.cameraMs, aspect, view.finalView);
    camera.position.set(...pose.position);
    camera.up.set(...pose.up);
    camera.lookAt(...pose.target);
    dealerSign.visible = view.phase === 'discussion' || view.phase === 'voting' || view.phase === 'expulsion'
      || (view.phase === 'finished' && view.finalView !== 'wheel');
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
    canvas.removeEventListener('click', selectBoard);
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
