/**
 * Titanic 3D Main Engine
 * Orchestrates the game loop, 3D rendering, and integration of specialized modules.
 */
import { game, ROOM_ORDER, ROOM_Y_POSITIONS, STATIONS } from './state.js';
import { initAudio } from './audio.js';
import { initEnvironment, updateEnvironment } from './environment.js';
import { initShip, updateShip, buildDetailedLifeboat } from './ship.js';
import { initCharacters, updateCharacterPose } from './characters.js';
import { initInteriors } from './interiors.js';
import { bowGroup, shipGroup, sternGroup } from './ship.js';
import { initInput, isMobile } from './input.js';
import { initVideoMenu, videoSettings } from './video-settings.js';
 
// Developer tool: Manual break trigger (Global access for test.html and console)
window.testBreak = () => {
    game.phase = 'sinking';
    game.ship.sinkStartTime = game.time - 61; // Jump past the fracture timer
    if (typeof showMessage === 'function') showMessage("ТЕСТ РОЗЛОМУ АКТИВОВАНО!");
    else console.warn("ТЕСТ РОЗЛОМУ АКТИВОВАНО!");
};

export let jackMesh, roseMesh;
export let scene;
export let gameStatus = 'playing'; // 'playing', 'won', 'lost'
export let winTimer = 0;
export let restartTimer = 0;
let camera, renderer, rescueBoat, roomGroups;

/** @type {THREE.AmbientLight} Global light for overall scene visibility */
let ambientLight;
/** @type {THREE.HemisphereLight} Natural sky/ground light gradient */
let hemiLight;
/** @type {THREE.DirectionalLight} Key light simulating the moon, provides shadows */
let moonLight;

/** Seconds both heroes must survive in the boat after the break: the stern needs ~150 s to go under. */
const WIN_SECONDS = 150;

/**
 * Deck Level Definitions
 * Used for character positioning and physics boundaries on different decks of the ship.
 */
const DECK_LEVELS = [
    { name: 'Boat Deck', y: 32.3, minX: -40, maxX: 30, zMax: 9.5 }, 
    { name: 'A-Deck', y: 29.8, minX: -60, maxX: 55, zMax: 12.5 },  
    { name: 'B-Deck', y: 26.3, minX: -70, maxX: 50, zMax: 14.5 }, 
    { name: 'Superstructure C', y: 22.3, minX: -80, maxX: 70, zMax: 15.5 },
    { name: 'Main Deck', y: 18.1, minX: -110, maxX: 110, zMax: 15.5 },
];

/**
 * Initializes the Three.js scene, engine settings, and all game modules.
 */
function init() {
    const container = document.getElementById('game-container');
//...

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a2b42); // Moonlight moody blue
    scene.fog = new THREE.FogExp2(0x1a2b42, 0.0025);

    camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 1000);
    camera.position.set(0, 40, 150);
    camera.lookAt(0, 10, 0);

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setSize(window.innerWidth, window.innerHeight);
    // Above 2x the extra pixels are barely visible but heat up the phone
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    // Tone mapping to brighten colors
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    const uiOverlay = document.getElementById('ui-overlay');
    if (container && uiOverlay) {
        container.insertBefore(renderer.domElement, uiOverlay);
    } else if (container) {
        container.appendChild(renderer.domElement);
    }

    // Lighting (Starts Evening, shifts to Night)
    ambientLight = new THREE.AmbientLight(0xffccaa, 2.0); // Warm evening initially
    scene.add(ambientLight);

    hemiLight = new THREE.HemisphereLight(0xffbb88, 0x080820, 1.2);
    scene.add(hemiLight);

    moonLight = new THREE.DirectionalLight(0xffa060, 2.0);
    // Front and to the side: +X, +Y, -Z (to match user's desired lighting shift)
    moonLight.position.set(150, 120, -100);
    moonLight.castShadow = true;
    moonLight.shadow.camera.left = -100;
    moonLight.shadow.camera.right = 100;
    moonLight.shadow.camera.top = 100;
    moonLight.shadow.camera.bottom = -100;
    scene.add(moonLight);

    // Visible Moon in the sky
    const moon = new THREE.Mesh(
        new THREE.CircleGeometry(25, 32),
        new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }) // Immune to fog
    );
    moon.position.set(600, 450, -400); // Front-left in the sky, matching moonlight origin
    moon.lookAt(0, 0, 0);
    scene.add(moon);

    // Init Modules
    initEnvironment(scene);
    initShip(scene);
    roomGroups = initInteriors(scene);

    const chars = initCharacters(scene);
    jackMesh = chars.jackMesh;
    roseMesh = chars.roseMesh;

    rescueBoat = buildDetailedLifeboat();
    // Start beside the ship relative to its initial path
    rescueBoat.position.set(10, 0.8, 18);
    rescueBoat.visible = false;
    scene.add(rescueBoat);

    initVideoMenu(applyVideoSettings); // sets shadow quality before the first render

    renderer.setAnimationLoop(limitedLoop);
}

/**
 * Applies the choices of the video menu; also safe to call while the game runs.
 * @param {{blur: boolean, shadows: string}} settings
 */
function applyVideoSettings({ blur, shadows }) {
    document.body.classList.toggle('no-blur', !blur);

    const type = shadows === 'low' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    if (renderer.shadowMap.type === type && moonLight.shadow.map) return;
    renderer.shadowMap.type = type;
    moonLight.shadow.mapSize.setScalar(shadows === 'low' ? 1024 : 2048);
    // The shadow texture and the shaders are rebuilt on the next frame
    moonLight.shadow.map?.dispose();
    moonLight.shadow.map = null;
    scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
}

// Global Event Listeners
window.addEventListener('resize', onWindowResize);

// Init check for Start UI + Input system
window.addEventListener('DOMContentLoaded', () => {
    // Initialize unified input system (keyboard + mobile touch)
    initInput(showMessage);

    const startBtn = document.getElementById('start-btn');
    if (startBtn) startBtn.addEventListener('click', startGame);

    const closeHelpMenu = document.getElementById('close-help');
    if (closeHelpMenu) {
        closeHelpMenu.addEventListener('click', () => {
            const helpMenu = document.getElementById('help-menu');
            if (helpMenu) helpMenu.classList.add('hidden');
        });
    }
});


function onWindowResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
}

/**
 * Displays an atmospheric message in the UI for a limited time.
 * @param {string} text - The message to display.
 */
function showMessage(text) {
    const msgBox = document.getElementById('message-display');
    if (!msgBox) return;
    msgBox.innerHTML = `<span style="color:#ccaa55; font-size:16px;">${text}</span>`;
    
    // Clear specifically this message after 5 seconds
    setTimeout(() => { 
        if (msgBox.innerText === text) msgBox.innerHTML = ''; 
    }, 5000);
}

/**
 * Starts the game officially: initiates audio and hides the start screen.
 */
function startGame() {
    initAudio(showMessage);
//...
    const startScreen = document.getElementById('start-screen');
    if (startScreen) {
        startScreen.style.opacity = 0;
        setTimeout(() => {
            startScreen.style.display = 'none';
            game.running = true;
            showMessage("Гра розпочата. Натискай '1', '2', '3' для керування. 'K' для кімнат.");
        }, 800);
    } else {
        game.running = true;
    }
}

/**
 * Handles camera movement and positioning logic.
 * Manages Third-person follow, Cinematic orbit for the ship, and Free-cam modes.
 */
function updateCamera() {
    const isInterior = game.currentRoom !== 'deck';
//...
    const yOffset = ROOM_Y_POSITIONS[game.currentRoom];

    if (isInterior) {
        scene.fog = null; // No fog indoors
        // Dim global exterior lights so interior point lights stand out
        if (ambientLight) ambientLight.intensity = 0.1;
        if (hemiLight) hemiLight.intensity = 0.1;
        if (moonLight) moonLight.intensity = 0.0;

        const activeMesh = game.controlMode === 'jack' ? jackMesh : roseMesh;
        if (!activeMesh) return; // fail-safe для тестів

        // Float tracking camera (third person interior view)
        camera.position.lerp(new THREE.Vector3(activeMesh.position.x * 0.4, yOffset + 12, activeMesh.position.z + 16), 0.05);
        camera.lookAt(new THREE.Vector3(activeMesh.position.x * 0.8, yOffset + 4, activeMesh.position.z - 8));
    } else {
        scene.fog = new THREE.FogExp2(0x08101a, 0.0025); // Bring fog back outdoors
        // Restore bright global moonlight
        if (ambientLight) ambientLight.intensity = 2.0;
        if (hemiLight) hemiLight.intensity = 1.2;
        if (moonLight) moonLight.intensity = 2.0;


        if (game.controlMode === 'ship') {
            const isSteering = game.keys['ArrowUp'] || game.keys['w'] ||
                game.keys['ArrowDown'] || game.keys['s'] ||
                game.keys['ArrowLeft'] || game.keys['a'] ||
                game.keys['ArrowRight'] || game.keys['d'];

            const dist = (game.camDist || 100) * 1.5;
            if (isSteering) {
                // Focus View: Higher angle to see icebergs ahead
                const targetCam = new THREE.Vector3(-dist * 1.5, 75 + (game.mouseY * 15), game.ship.zPos + (game.mouseX * 25));
                camera.position.lerp(targetCam, 0.03); 
                camera.lookAt(80, 5, game.ship.zPos); // Look further towards the bow/horizon
            } else {
                // Cinematic Orbit: Higher baseline
                const orbitSpeed = game.time * 0.1;
                const camX = Math.sin(orbitSpeed) * dist * 1.2;
                const camZ = game.ship.zPos + Math.cos(orbitSpeed) * dist * 0.8;
                const peekX = game.mouseX * 20;
                const peekY = -game.mouseY * 15;
                camera.position.lerp(new THREE.Vector3(camX + peekX, 60 + peekY, camZ), 0.02);
                camera.lookAt(0, 10, game.ship.zPos);
            }
        } else if (game.controlMode === 'freecam') {
            const spd = 2;
            if (game.keys['ArrowUp'] || game.keys['w']) camera.position.z -= spd;
            if (game.keys['ArrowDown'] || game.keys['s']) camera.position.z += spd;
            if (game.keys['ArrowLeft'] || game.keys['a']) camera.position.x -= spd;
            if (game.keys['ArrowRight'] || game.keys['d']) camera.position.x += spd;
            // Freecam looks where you "tilt" the mouse
            camera.lookAt(game.mouseX * 100, 10 - game.mouseY * 50, -100);
        } else {
            const activeMesh = game.controlMode === 'jack' ? jackMesh : roseMesh;
            if (!activeMesh) return;
            const worldPos = new THREE.Vector3();
            activeMesh.getWorldPosition(worldPos);
            
            // 3rd Person Follow or Cinematic "Fly" shot
            const dist = game.camDist || 40;
            
            if (game.players.rose.pose === 'fly') {
                // Cinematic front view for the "I'm flying" scene
                const targetCam = new THREE.Vector3(worldPos.x + 20, worldPos.y + 5, worldPos.z);
                camera.position.lerp(targetCam, 0.05);
                camera.lookAt(worldPos.x, worldPos.y + 4, worldPos.z);
            } else {
                // Standard Third Person Follow with mouse peek
                const targetCam = new THREE.Vector3(
                    worldPos.x + (game.mouseX * 10), 
                    worldPos.y + (dist * 0.4) - (game.mouseY * 5), 
                    worldPos.z + dist
                );
                camera.position.lerp(targetCam, 0.06);
                camera.lookAt(worldPos.x, worldPos.y + 4, worldPos.z - 10);
            }
        }
    }
}

/**
 * Core Gameplay Mechanics Loop
 * Manages movement limits, interaction zones, survival degradation, and UI updates.
 */
function updateGameplay() {
    const isInterior = game.currentRoom !== 'deck';
//...
    const yOffset = ROOM_Y_POSITIONS[game.currentRoom];

    if (game.phase === 'sinking') {
        if (rescueBoat) {
            rescueBoat.visible = true;
            if (!game.ship.boatPositioned) {
                // Sync boat Z with ship's last Z to make sure it's nearby
                rescueBoat.position.z = game.ship.zPos || 0;
                game.ship.boatPositioned = true;
            }
        }
    }

    const modeIndicator = document.getElementById('current-mode');
    if (modeIndicator) {
        modeIndicator.textContent = game.controlMode === 'ship' ? 'Корабель' : (game.controlMode === 'freecam' ? 'Вільна Камера' : game.players[game.controlMode].name);
    }

    // Move Logic
    if (game.controlMode === 'ship' && !isInterior) {
        if (game.phase === 'sailing') {
            const j = game.joystick || { x: 0, y: 0, dist: 0 };
            
            // Proportional Speed (Analog feel)
            if (j.y > 0.1) game.ship.speed = Math.min(3, game.ship.speed + 0.02 * j.y);
            else if (j.y < -0.1) game.ship.speed = Math.max(0, game.ship.speed + 0.02 * j.y);
            else if (game.keys['w']) game.ship.speed = Math.min(3, game.ship.speed + 0.02);
            else if (game.keys['s']) game.ship.speed = Math.max(0, game.ship.speed - 0.02);

            // Proportional Steering (Analog feel)
            game.ship.zPos = game.ship.zPos || 0;
            if (Math.abs(j.x) > 0.1) {
                game.ship.zPos -= j.x * 0.8; // Corrected sign for joystick (Right = -Z)
            } else {
                // Handle Steering (Bow turns first, then ship follows)
                if (game.keys['a'] || game.keys['ArrowLeft']) {
                    game.ship.zPos += 0.4 * game.ship.speed; 
                }
                if (game.keys['d'] || game.keys['ArrowRight']) {
                    game.ship.zPos -= 0.4 * game.ship.speed; 
                }
            }
        } else {
            game.ship.speed = 0; // Stop moving forward after hit
        }
    } else if (game.controlMode === 'jack' || game.controlMode === 'rose') {
        const activeMesh = game.controlMode === 'jack' ? jackMesh : roseMesh;
        
        if (activeMesh) {
            activeMesh.userData = activeMesh.userData || { dirX: 0, dirZ: 0 };
            
            let spd = (game.keys['Shift'] ? 0.45 : 0.25) * (game.currentRoom === 'deck' ? 1.0 : 0.7);
            
            const playerState = game.players[game.controlMode];
            // Gameplay Penalties:
            if (playerState.mood < 30) spd *= 0.5; // Slow down if sad
            if (playerState.hunger < 10) spd = 0.25; // Cannot run if starving
            if (playerState.energy < 20) spd *= 0.8; // Fatigue penalty
            
    
            // Movement bounds (Deck vs Interior)
            let cx = activeMesh.position.x;
            let cz = activeMesh.position.z;
    
            let targetX = cx, targetZ = cz;
            let isMoving = false;
    
            if (game.keys['ArrowUp'] || game.keys['w']) { targetZ -= spd; isMoving = true; activeMesh.userData.dirX = 0; activeMesh.userData.dirZ = -1; }
            if (game.keys['ArrowDown'] || game.keys['s']) { targetZ += spd; isMoving = true; activeMesh.userData.dirX = 0; activeMesh.userData.dirZ = 1; }
            if (game.keys['ArrowLeft'] || game.keys['a']) { targetX -= spd; isMoving = true; activeMesh.userData.dirX = -1; activeMesh.userData.dirZ = 0; }
            if (game.keys['ArrowRight'] || game.keys['d']) { targetX += spd; isMoving = true; activeMesh.userData.dirX = 1; activeMesh.userData.dirZ = 0; }
    
            if (isMoving) {
                // Apply Movement
                activeMesh.position.x = targetX;
                activeMesh.position.z = targetZ;
    
                // Face movement direction
                const tgtRot = Math.atan2(-activeMesh.userData.dirZ, activeMesh.userData.dirX);
                activeMesh.rotation.y += (tgtRot - activeMesh.rotation.y) * 0.2;

                // Automatic Deck Switching (Step up/down)
                const currentDeck = playerState.deckLevel || 0;
                for (let i = 0; i < DECK_LEVELS.length; i++) {
                    const deck = DECK_LEVELS[i];
                    if (targetX >= deck.minX && targetX <= deck.maxX && Math.abs(targetZ) <= deck.zMax) {
                        if (playerState.deckLevel !== i) {
                            playerState.deckLevel = i;
                            showMessage("Перехід на: " + deck.name);
                        }
                        break; 
                    }
                }
            }
            
            // Manual Deck Switching (Q/E)
            if (game.keys['q'] || game.keys['Q']) {
                game.keys['q'] = false; game.keys['Q'] = false;
                playerState.deckLevel = Math.min(DECK_LEVELS.length - 1, (playerState.deckLevel || 0) + 1);
                showMessage("Палуба: " + DECK_LEVELS[playerState.deckLevel].name);
            }
            if (game.keys['e'] || game.keys['E']) {
                game.keys['e'] = false; game.keys['E'] = false;
                playerState.deckLevel = Math.max(0, (playerState.deckLevel || 0) - 1);
                showMessage("Палуба: " + DECK_LEVELS[playerState.deckLevel].name);
            }
        }
    }

    // Global Survival & UI logic for all characters
    const isMovingNow = (game.keys['w'] || game.keys['s'] || game.keys['a'] || game.keys['d'] ||
        game.keys['ArrowUp'] || game.keys['ArrowDown'] || game.keys['ArrowLeft'] || game.keys['ArrowRight']);

    ['jack', 'rose'].forEach(p => {

        const player = game.players[p];
        const isPlayerInterior = game.currentRoom !== 'deck' || player.saved;
        const mesh = p === 'jack' ? jackMesh : roseMesh;

        // 1. Interactive Zones Proximity Check
        const station = STATIONS[game.currentRoom];
        let currentStationType = null;
        if (station) {
            const px = mesh ? mesh.position.x : player.x;
            const pz = mesh ? mesh.position.z : player.z;
            const distToStation = Math.hypot(px - station.x, pz - station.z);
            if (distToStation < station.radius) {
                currentStationType = station.type;
                // Passive Area Effects (e.g. Lounge Fireplace)
                if (currentStationType === 'heat') {
                    player.warmth = Math.min(100, player.warmth + 1);
                    player.mood = Math.min(100, player.mood + 0.5);
                }
                // Active Station Actions (Requires keys)
                if (currentStationType === 'food' && game.keys['f']) {
                    player.hunger = Math.min(100, player.hunger + 1.5);
                }
                if (currentStationType === 'sleep' && game.keys['x']) {
                    player.energy = Math.min(100, player.energy + 1.2);
                }
            }
        }

        // 2. Survival degradation (Paused on rescue boat)
        let isOnBoat = player.saved || false;
        if (!isOnBoat && rescueBoat && !isPlayerInterior) {
            const px = mesh ? mesh.position.x : player.x;
            const pz = mesh ? mesh.position.z : player.z;
            const dist = Math.hypot(px - rescueBoat.position.x, pz - rescueBoat.position.z);
            if (dist < 12) isOnBoat = true; 
        }

        player.onBoat = isOnBoat;

        if (game.time % 2 < 0.02 && gameStatus === 'playing') {
            if (!isOnBoat) {
                player.hunger = Math.max(0, player.hunger - (player.pose === 'lie' ? 0.05 : 0.2));
                
                // Warmth drops fast outdoors, especially if sinking
                let dropWarmth = isPlayerInterior ? 0.05 : 0.25;
                if (game.phase === 'sinking' && !isPlayerInterior) {
                    // Slower freezing until the break as requested (2x drop instead of 4x)
                    dropWarmth *= game.ship.isBroken ? 4 : 2; 
                }
                player.warmth = Math.max(0, player.warmth - dropWarmth);
            }

            // Energy drops if hunger/warmth are low
            if (player.hunger < 1 || player.warmth < 1 || player.energy < 1) {
                gameStatus = 'lost';
                showFinalStatus("ПОРАЗКА", "Герої не витримали суворих випробувань океану...");
                restartTimer = 15;
            }

            if (!isOnBoat) {
                if (player.hunger < 20 || player.warmth < 20) {
                    player.energy = Math.max(0, player.energy - 1.0);
                } else if (player.pose === 'lie') {
                    player.energy = Math.min(100, player.energy + 2.0);
                } else if (player.pose === 'sit') {
                    player.energy = Math.min(100, player.energy + 1.0);
                } else {
                    player.energy = Math.max(0, player.energy - 0.2); // natural standing drain
                }
            }

            const avgStatus = (player.hunger + player.warmth + player.energy) / 3;
            player.mood += (avgStatus - player.mood) * 0.1;
        }

        // 3. Status Alerts (Atmospheric callouts)
        if (player.warmth < 15 && Math.random() < 0.01) showMessage(`${player.name}: Я замерзаю...`);
        if (player.hunger < 15 && Math.random() < 0.01) showMessage(`${player.name}: Потрібно поїсти...`);
        if (player.energy < 15 && Math.random() < 0.01) showMessage(`${player.name}: Сил більше немає...`);

        // Interaction overrides (Only if controlled)
        if (game.controlMode === p) {
            const mesh = p === 'jack' ? jackMesh : roseMesh;
            if (game.keys['f'] || game.keys['F']) {
                if (currentStationType === 'food') {
                    player.pose = 'eat';
                    player.hunger = Math.min(100, player.hunger + 1.0);
                } else if (game.time % 1 < 0.1) {
                    showMessage("Потрібно підійти до столу щоб поїсти");
                }
            } else if (game.keys['x'] || game.keys['X']) {
                game.keys['x'] = false; game.keys['X'] = false;
                if (currentStationType === 'sleep') {
                    player.pose = player.pose === 'lie' ? 'stand' : 'lie';
                } else {
                    showMessage("Відпочивати можна лише у каюті біля ліжка");
                }
            } else if (game.keys['c'] || game.keys['C']) {
                game.keys['c'] = false; game.keys['C'] = false;
                player.pose = player.pose === 'bow' ? 'stand' : 'bow';
            } else if (game.keys['z'] || game.keys['Z']) {
                game.keys['z'] = false; game.keys['Z'] = false;
                player.pose = player.pose === 'sit' ? 'stand' : 'sit';
            } else if (p === 'rose' && (game.keys['l'] || game.keys['L'])) {
                const dist = Math.hypot(game.players.jack.x - game.players.rose.x, game.players.jack.z - game.players.rose.z);
                if (dist < 8) {
                    player.pose = 'fly';
                    player.mood = 100;
                    game.players.jack.pose = 'fly';
                } else {
                    player.pose = 'stand';
                }
            } else {
                if (player.pose === 'eat' || player.pose === 'fly') player.pose = 'stand';
                if (isMovingNow && ['sit', 'lie', 'bow'].includes(player.pose)) player.pose = 'stand';
            }
            if (mesh) {
                player.x = mesh.position.x;
                player.z = mesh.position.z;
            }
        }

        // Visual fly sync
        if (p === 'jack' && game.players.rose.pose === 'fly') {
            const dist = Math.hypot(game.players.jack.x - game.players.rose.x, game.players.jack.z - game.players.rose.z);
            if (dist < 8) player.pose = 'fly';
        }

        // Update UI
        const bars = {
            hunger: document.getElementById(p + '-hunger'),
            warmth: document.getElementById(p + '-warmth'),
            energy: document.getElementById(p + '-energy'),
            mood: document.getElementById(p + '-mood')
        };
        
        Object.entries(bars).forEach(([stat, el]) => {
            if (!el) return;
            const val = player[stat];
            el.style.width = val + '%';
            
            // Color Coding: Red (<25), Orange (<50), Greenish (>50)
            if (val < 25) el.style.background = '#ff4444';
            else if (val < 50) el.style.background = '#ffaa44';
            else {
                // Restore defaults
                if (stat === 'energy') el.style.background = '#4af';
                else if (stat === 'mood') el.style.background = '#f4a';
                else el.style.background = 'linear-gradient(90deg, #8a6d2b, #c9a240)';
            }
        });
    });

    // Apply updated animations to mesh
    if (jackMesh) updateCharacterPose(jackMesh, game.players.jack.pose);
    if (roseMesh) updateCharacterPose(roseMesh, game.players.rose.pose);


    // Physics mapping for both characters
    ['jack', 'rose'].forEach(key => {
        const mesh = key === 'jack' ? jackMesh : roseMesh;
        if (!mesh) return; // fail-safe for tests
        
        const playerState = game.players[key];
        if (playerState.saved) return; // Keep them sitting in the lifeboat

        if (isInterior) {
            if (scene && mesh.parent !== scene) { scene.add(mesh); }
            mesh.position.x = Math.max(-28, Math.min(mesh.position.x, 28));
            mesh.position.z = Math.max(-18, Math.min(mesh.position.z, 18));
            mesh.position.y = yOffset + 2.25;
            if (mesh.userData && (mesh.userData.dirX !== 0 || mesh.userData.dirZ !== 0)) {
                mesh.rotation.y = Math.atan2(mesh.userData.dirX, mesh.userData.dirZ);
            }
        } else {
            // Outdoor Deck Rules: Characters become physical children of the tumbling ship parts
            let target = typeof shipGroup !== 'undefined' ? shipGroup : null;
            if (game.ship.isBroken) {
                target = (mesh.position.x < 0) ? (typeof sternGroup !== 'undefined' ? sternGroup : null) : (typeof bowGroup !== 'undefined' ? bowGroup : null);
            }
            
            // Only parent if target exists (3D scene ready)
            if (target && mesh.parent !== target) { target.add(mesh); }

            const dLevel = Math.max(0, Math.min(playerState.deckLevel || 0, DECK_LEVELS.length - 1));
            const bounds = DECK_LEVELS[dLevel];

            if (bounds) {
                mesh.position.x = Math.max(bounds.minX, Math.min(mesh.position.x, bounds.maxX));
                mesh.position.z = Math.max(-bounds.zMax, Math.min(mesh.position.z, bounds.zMax));
                // Dynamic height for Main Deck based on ship's shear (curve)
                let targetY = bounds.y;
                if (bounds.name === 'Main Deck') {
                    const x = mesh.position.x;
                    if (x > 20) { // Bow shear (Updated for 220 length)
                        const t = (x - 20) / (110 - 20);
                        targetY += Math.pow(t, 2) * 5.5;
                    } else if (x < -20) { // Stern shear
                        const t = (Math.abs(x) - 20) / (110 - 20);
                        targetY += Math.pow(t, 2) * 2;
                    }
                }
                mesh.position.y = targetY;
            }

            if (mesh.userData && (mesh.userData.dirX !== 0 || mesh.userData.dirZ !== 0)) {
                mesh.rotation.y = Math.atan2(mesh.userData.dirX, mesh.userData.dirZ);
            }

            // Lifeboat Rescue Jump trigger
            if (game.phase === 'sinking' && rescueBoat) {
                rescueBoat.visible = true;
                // Position boat safely beside the ship (Increased offset to 25 to avoid clipping)
                rescueBoat.position.z = game.ship.zPos + 25;
                
                if (mesh.position.z > bounds.zMax - 1 && Math.abs(mesh.position.x - 10) < 15) {
                    playerState.saved = true;
                    rescueBoat.add(mesh);
                    mesh.position.set(key === 'jack' ? -1 : 1, 0.4, 0);
                    showMessage("Ура! " + playerState.name + " у безпеці в шлюпці!");
                }
            }
        }
    });
}

const LOGIC_FPS = 60;
let nextFrameAt = 0;

/**
 * Caps rendering at 60 or 30 FPS (video menu). Game logic advances in fixed steps,
 * 60 per second, so 30 FPS runs two steps per rendered frame at the same game speed.
 * @param {number} now - requestAnimationFrame timestamp in ms.
 */
function limitedLoop(now) {
    if (now < nextFrameAt - 1) return; // 1 ms tolerance for timer jitter
    nextFrameAt = Math.max(nextFrameAt + 1000 / videoSettings.fps, now);
    for (let i = LOGIC_FPS / videoSettings.fps; i > 0; i--) gameLoop();

    for (const room in roomGroups) roomGroups[room].visible = room === game.currentRoom;
    renderer.render(scene, camera);
}

/**
 * One fixed logic step (1/60 s): sets the clock and updates all high-level systems.
 */
function gameLoop() {
    if (game.running) {
//...
        game.time += 0.016;
        updateEnvironment(game.time);
        updateShip(shipGroup);
        updateGameplay();
        updateCamera();
    }
    if (gameStatus === 'playing') {
        // Victory only possible AFTER the ship breaks and both are saved
        if (game.ship.isBroken && game.players.jack.onBoat && game.players.rose.onBoat) {
            winTimer += 0.016; 
            if (winTimer > WIN_SECONDS) {
                gameStatus = 'won';
                showFinalStatus("ПЕРЕМОГА", "Джек та Роуз врятовані! Легенда продовжується...");
                restartTimer = 15;
            }
        } else {
            winTimer = 0;
        }
    }

    if (restartTimer > 0) {
        restartTimer -= 0.016;
        const bar = document.getElementById('restart-progress');
        if (bar) bar.style.width = (restartTimer / 15 * 100) + '%';
        
        if (restartTimer < 0.1) {
            location.reload();
        }
    }
}

/**
 * Shows the fullscreen Win/Loss overlay
 */
function showFinalStatus(title, desc) {
    const overlay = document.getElementById('game-status-overlay');
    const titleEl = document.getElementById('status-title');
    const descEl = document.getElementById('status-desc');
    
    if (!overlay) return;
    
    titleEl.innerText = title;
    descEl.innerText = desc;
    
    if (title === 'ПОРАЗКА') titleEl.style.color = '#ff4444';
    else titleEl.style.color = '#ccaa55';
    
    overlay.classList.remove('hidden');
}

/**
 * Automated Diagnostic Test
 * Verifies message timeouts and iceberg spawning logic.
 * Run in console via: window.runDiagnostics()
 */
window.runDiagnostics = function() {
    console.log("🧪 DIAGNOSTICS_STARTED");
    
    // 1. Test Messages
    const testMsg = "Тест Повідомлення: Зникне через 5 сек...";
    showMessage(testMsg);
    console.log(" - Message triggered. Waiting 5.5s to verify clearing...");
    
    setTimeout(() => {
        const msgBox = document.getElementById('message-display');
        if (msgBox && msgBox.innerHTML.includes(testMsg)) {
            console.error(" ❌ Msg Timeout FAILED: Message still present after 5.5s");
        } else {
            console.log(" ✅ Msg Timeout PASSED: Message cleared.");
        }
    }, 5500);

    // 2. Test Iceberg T-Cycle
    console.log(" - Testing Iceberg Mode cycle (should not jump)...");
    const initMode = game.icebergMode;
    game.t_pressed = false; // reset
    handleToggleKey('t'); // cycle to next
    console.log("   New Mode:", game.icebergMode);
    
    // 3. Test Environmental Spawns
    console.log(" - Forcing Iceberg Spawn...");
    if (typeof window.spawnIceberg === 'function') {
        window.spawnIceberg();
        console.log(" ✅ Spawn Triggered.");
    } else {
        console.warn(" ⚠️ window.spawnIceberg not exposed, check environment.js for exposure.");
    }

    // 4. Test Sinking Sequence (DRAMA)
    console.log(" - Testing Sinking Sequence Trigger...");
    console.log("   TIP: The ship will start sinking BOW-FIRST now.");
    game.phase = 'sinking';
    game.ship.sinkStartTime = game.time;
    game.ship.speed = 0;
};

export { updateGameplay, init };

// Window load init (only if game container exists)
if (document.getElementById('game-container')) {
    init();
}
