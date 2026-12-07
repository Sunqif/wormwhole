import * as THREE from 'three';
import { Engine } from './core/Engine';
import { Universe } from './world/Universe';
import { ORIGIN } from './world/definitions';

const engine = new Engine(document.getElementById('app')!);
const universe = new Universe(ORIGIN);
const scene = universe.bgScene;
scene.add(universe.fgGroup);
scene.add(new THREE.AmbientLight(0x404050, 1));
const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.position.copy(universe.sunDirection);
scene.add(sun);

engine.start(({ dt, time }) => {
  engine.camera.position.set(Math.sin(time * 0.1) * 200, 30, -time * 40);
  engine.camera.lookAt(260, 90, -3600);
  universe.update(dt, time, engine.camera, engine.pixelRatio, true);
  engine.renderer.render(scene, engine.camera);
});
