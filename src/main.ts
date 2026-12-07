import * as THREE from 'three';
import { Engine } from './core/Engine';
import { Universe } from './world/Universe';
import { ORIGIN } from './world/definitions';
import { Ship } from './ship/Ship';

const engine = new Engine(document.getElementById('app')!);
const renderer = engine.renderer;
const pmrem = new THREE.PMREMGenerator(renderer);
const universe = new Universe(ORIGIN);
universe.capture(renderer, pmrem);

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

engine.start(({ dt, time }) => {
  ship.velocity.set(0, 0, -60);
  ship.group.position.addScaledVector(ship.velocity, dt);
  ship.throttle = 0.6 + 0.4 * Math.sin(time);
  ship.update(dt, time, engine.pixelRatio);
  const a = time * 0.25;
  engine.camera.position.copy(ship.group.position).add(new THREE.Vector3(Math.sin(a) * 26, 7, Math.cos(a) * 26));
  engine.camera.lookAt(ship.group.position);
  universe.update(dt, time, engine.camera, engine.pixelRatio, true);
  renderer.autoClear = true;
  renderer.render(universe.bgScene, engine.camera);
  renderer.autoClear = false;
  renderer.clearDepth();
  renderer.render(fg, engine.camera);
});
