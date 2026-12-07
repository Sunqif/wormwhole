import * as THREE from 'three';
import { Engine } from './core/Engine';
import { Universe } from './world/Universe';
import { ORIGIN, DESTINATION } from './world/definitions';
import { Ship } from './ship/Ship';
import { Wormhole } from './wormhole/Wormhole';
import { PostFX } from './post/PostFX';

const engine = new Engine(document.getElementById('app')!);
const renderer = engine.renderer;
const pmrem = new THREE.PMREMGenerator(renderer);
const universe = new Universe(ORIGIN);
const other = new Universe(DESTINATION);
universe.capture(renderer, pmrem);
other.capture(renderer, pmrem);

const fg = new THREE.Scene();
fg.environment = universe.envMap;
fg.add(universe.fgGroup);
fg.add(new THREE.AmbientLight(0x223344, 1));
const sun = new THREE.DirectionalLight(0xfff0dd, 3.5);
sun.position.copy(universe.sunDirection).multiplyScalar(100);
fg.add(sun);

const ship = new Ship();
fg.add(ship.group, ship.trail.points);
ship.setEngineColor(new THREE.Color(0.35, 0.7, 1.0));
const wormhole = new Wormhole();
wormhole.group.position.copy(ORIGIN.wormhole.position);
wormhole.setAxis(new THREE.Vector3(0, 0, 1));
wormhole.radius = 160; wormhole.reveal = 1; wormhole.openness = 0.4;
fg.add(wormhole.group);

const post = new PostFX(renderer, universe.bgScene, fg, engine.camera);
post.scenePass.setCubeMaps(universe.cubeTarget.texture, other.cubeTarget.texture);
engine.onResize((w, h, pr) => post.setSize(w, h, pr));
engine.resize();
const q = new URLSearchParams(location.search);
const dist = Number(q.get('d') || 1400);
if (q.has('nobloom')) post.bloom.enabled = false;
if (q.has('nofg')) wormhole.group.visible = false;

engine.start(({ dt, time }) => {
  ship.group.position.copy(ORIGIN.wormhole.position).add(new THREE.Vector3(0, -20, dist));
  ship.velocity.set(0, 0, -100);
  ship.throttle = 0.8;
  ship.update(dt, time, engine.pixelRatio);
  engine.camera.position.copy(ship.group.position).add(new THREE.Vector3(8, 9, 32));
  engine.camera.lookAt(ORIGIN.wormhole.position);
  engine.camera.updateMatrixWorld();
  universe.update(dt, time, engine.camera, engine.pixelRatio, true);
  wormhole.update(dt, time, engine.pixelRatio);
  const L = post.scenePass.params;
  L.position.copy(wormhole.group.position); L.radius = wormhole.radius; L.strength = 1.6; L.throat = 1; L.swirl = 0.3;
  L.colorA.copy(wormhole.colorA); L.colorB.copy(wormhole.colorB);
  post.scenePass.setTime(time);
  post.render(dt);
});
