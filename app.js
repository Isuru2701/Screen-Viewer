import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { PointerLockControls } from "three/addons/controls/PointerLockControls.js";

const canvas = document.querySelector("#scene");
const statusMessage = document.querySelector("#status");
const uploadInput = document.querySelector("#video-upload");
const uploadLabel = document.querySelector("#upload-label");
const video = document.querySelector("#video-source");

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setSize(window.innerWidth, window.innerHeight);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x11151b);

const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 2000);
const controls = new PointerLockControls(camera, document.body);
const audioListener = new THREE.AudioListener();
camera.add(audioListener);
const clock = new THREE.Clock();
const movement = { forward: false, backward: false, left: false, right: false };

scene.add(new THREE.HemisphereLight(0xe4eeff, 0x33302c, 2.1));

const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.5);
keyLight.position.set(6, 12, 8);
scene.add(keyLight);

let mapRoot;
let mapBounds;
let screenMeshes = [];
let speakerAudio;
let videoTexture;
let activeVideoUrl;
let statusTimer;
let worldScale = 1;

function showStatus(message, isError = false, autoHide = false) {
  window.clearTimeout(statusTimer);
  statusMessage.textContent = message;
  statusMessage.classList.toggle("is-error", isError);
  statusMessage.classList.remove("is-hidden");
  if (autoHide) {
    statusTimer = window.setTimeout(() => statusMessage.classList.add("is-hidden"), 3500);
  }
}

function normalizeName(name) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function findScreenMeshes(root) {
  const targets = [];
  root.traverse((object) => {
    if (normalizeName(object.name) === "screenunedited") targets.push(object);
  });

  const meshes = new Set();
  for (const target of targets) {
    if (target.isMesh) meshes.add(target);
    target.traverse((object) => {
      if (object.isMesh) meshes.add(object);
    });
  }
  return [...meshes];
}

function attachAudioToSpeakers(root) {
  let speakers;
  root.traverse((object) => {
    if (!speakers && normalizeName(object.name) === "speakers") speakers = object;
  });
  if (!speakers) return false;

  speakerAudio = new THREE.PositionalAudio(audioListener);
  speakerAudio.setRefDistance(10 * worldScale);
  speakerAudio.setMaxDistance(100 * worldScale);
  speakerAudio.setMediaElementSource(video);
  speakers.add(speakerAudio);
  return true;
}

function placePlayer() {
  const center = mapBounds.getCenter(new THREE.Vector3());
  const screenBounds = new THREE.Box3();
  for (const mesh of screenMeshes) screenBounds.expandByObject(mesh);
  const screenCenter = screenBounds.isEmpty() ? center : screenBounds.getCenter(new THREE.Vector3());

  worldScale = Math.max(mapBounds.max.x - mapBounds.min.x, mapBounds.max.z - mapBounds.min.z) / 100;
  const eyeHeight = 1.65 * worldScale;
  controls.object.position.set(screenBounds.isEmpty() ? center.x : screenBounds.max.x + 8 * worldScale,
    mapBounds.min.y + eyeHeight,
    screenCenter.z);
  clampPlayerToMap();

  const direction = screenCenter.clone().sub(controls.object.position);
  controls.object.rotation.order = "YXZ";
  controls.object.rotation.y = Math.atan2(-direction.x, -direction.z);
  controls.object.rotation.x = Math.atan2(direction.y, Math.hypot(direction.x, direction.z));
}

function clampPlayerToMap() {
  if (!mapBounds) return;
  const position = controls.object.position;
  const margin = 0.25 * worldScale;
  position.x = THREE.MathUtils.clamp(position.x, mapBounds.min.x + margin, mapBounds.max.x - margin);
  position.z = THREE.MathUtils.clamp(position.z, mapBounds.min.z + margin, mapBounds.max.z - margin);
}

function setScreenVideo() {
  if (!videoTexture || screenMeshes.length === 0) return;
  for (const mesh of screenMeshes) {
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const updatedMaterials = materials.map((material) => {
      const updated = material.clone();
      updated.map = videoTexture;
      updated.emissiveMap = videoTexture;
      updated.emissive.set(0xffffff);
      updated.emissiveIntensity = 1;
      updated.needsUpdate = true;
      return updated;
    });
    mesh.material = Array.isArray(mesh.material) ? updatedMaterials : updatedMaterials[0];
  }
}

function disposeVideoTexture() {
  if (videoTexture) {
    videoTexture.dispose();
    videoTexture = undefined;
  }
}

uploadInput.addEventListener("change", () => {
  const file = uploadInput.files?.[0];
  if (!file) return;
  if (!file.type.startsWith("video/")) {
    showStatus("Choose a video file to display on the screen.", true);
    uploadInput.value = "";
    return;
  }
  if (!speakerAudio) {
    showStatus('The FBX does not contain a "Speakers" object for audio.', true);
    uploadInput.value = "";
    return;
  }
  if (screenMeshes.length === 0) {
    showStatus('The FBX does not contain a mesh named "Screen Unedited".', true);
    uploadInput.value = "";
    return;
  }

  audioListener.context.resume().catch((error) => {
    console.error("Could not enable positional audio:", error);
    showStatus("Could not enable audio playback in this browser.", true);
  });

  const nextUrl = URL.createObjectURL(file);
  video.pause();
  video.muted = false;
  video.src = nextUrl;
  video.load();
  video.addEventListener("loadeddata", async function onLoaded() {
    video.removeEventListener("loadeddata", onLoaded);
    disposeVideoTexture();
    videoTexture = new THREE.VideoTexture(video);
    videoTexture.colorSpace = THREE.SRGBColorSpace;
    videoTexture.minFilter = THREE.LinearFilter;
    videoTexture.magFilter = THREE.LinearFilter;
    setScreenVideo();
    try {
      await video.play();
      uploadLabel.textContent = "Change video";
      showStatus(`Playing ${file.name} on the screen.`, false, true);
    } catch (error) {
      console.error("Could not start the uploaded video:", error);
      showStatus("The video is ready, but your browser could not start playback.", true);
    }

    if (activeVideoUrl) URL.revokeObjectURL(activeVideoUrl);
    activeVideoUrl = nextUrl;
  }, { once: true });
  video.addEventListener("error", () => {
    showStatus("This video could not be loaded by your browser.", true);
    URL.revokeObjectURL(nextUrl);
  }, { once: true });
  uploadInput.value = "";
});

canvas.addEventListener("click", () => {
  if (!mapRoot || controls.isLocked) return;
  controls.lock();
});

function setMovementKey(event, pressed) {
  switch (event.code) {
    case "KeyW":
    case "ArrowUp":
      movement.forward = pressed;
      break;
    case "KeyS":
    case "ArrowDown":
      movement.backward = pressed;
      break;
    case "KeyA":
      movement.left = pressed;
      break;
    case "KeyD":
      movement.right = pressed;
      break;
    case "ArrowUp":
      movement.forward = pressed;
      break;
    case "ArrowDown":
      movement.backward = pressed;
      break;
    default:
      return;
  }
  event.preventDefault();
}

document.addEventListener("keydown", (event) => {
  if (event.code === "KeyP" && video.src) {
    event.preventDefault();
    if (video.paused) {
      video.play().catch((error) => {
        console.error("Could not resume video playback:", error);
        showStatus("Could not resume video playback.", true);
      });
    } else {
      video.pause();
    }
    return;
  }

  if ((event.code === "ArrowLeft" || event.code === "ArrowRight") && video.src) {
    event.preventDefault();
    const offset = event.code === "ArrowLeft" ? -1 : 1;
    const end = Number.isFinite(video.duration) ? video.duration : Number.POSITIVE_INFINITY;
    video.currentTime = THREE.MathUtils.clamp(video.currentTime + offset, 0, end);
    return;
  }

  setMovementKey(event, true);
});
document.addEventListener("keyup", (event) => setMovementKey(event, false));
window.addEventListener("blur", () => {
  movement.forward = false;
  movement.backward = false;
  movement.left = false;
  movement.right = false;
});

function animate() {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), 0.05);
  if (controls.isLocked) {
    const speed = 5 * worldScale * delta;
    const forward = Number(movement.forward) - Number(movement.backward);
    const sideways = Number(movement.right) - Number(movement.left);
    if (forward) controls.moveForward(forward * speed);
    if (sideways) controls.moveRight(sideways * speed);
    clampPlayerToMap();
  }
  renderer.render(scene, camera);
}

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const loader = new FBXLoader();
loader.load(
  new URL("./screen%20display%20check.fbx", import.meta.url).href,
  (root) => {
    mapRoot = root;
    scene.add(mapRoot);
    mapBounds = new THREE.Box3().setFromObject(mapRoot);
    screenMeshes = findScreenMeshes(mapRoot);
    camera.far = Math.max(2000, mapBounds.getSize(new THREE.Vector3()).length() * 2);
    camera.updateProjectionMatrix();
    placePlayer();
    const hasSpeakers = attachAudioToSpeakers(root);
    showStatus(
      screenMeshes.length > 0 && hasSpeakers
        ? "Map ready. Upload a video to put it on the screen."
        : screenMeshes.length === 0
          ? 'Map loaded, but no "Screen Unedited" mesh was found.'
          : 'Map loaded, but no "Speakers" object was found.',
      screenMeshes.length === 0 || !hasSpeakers,
      screenMeshes.length > 0 && hasSpeakers,
    );
  },
  (event) => {
    if (event.total > 0) showStatus(`Loading map… ${Math.round((event.loaded / event.total) * 100)}%`);
  },
  (error) => {
    console.error("Could not load the FBX map:", error);
    showStatus("Could not load the map. Make sure the FBX file is beside this page.", true);
  },
);

animate();
