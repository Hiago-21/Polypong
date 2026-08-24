const socket = io();
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const scoreboard = document.getElementById('scoreboard');
const playerCountEl = document.getElementById('player-count');
const lobbyOverlay = document.getElementById('lobby-overlay');
const lobbyStatus = document.getElementById('lobby-status');
const readyBtn = document.getElementById('ready-btn');
const powerupMenu = document.getElementById('powerup-menu');
const powerupOptions = document.getElementById('powerup-options');
const targetSelect = document.getElementById('target-select');
const powerupBtn = document.getElementById('powerup-btn');

let localGameState = null;
let touchStartX = 0;
let lastInputAt = 0;
let lastUiSignature = '';
let selectedPowerup = '';
let selectedTarget = '';
const inputInterval = 1000 / 30;
const powerupLabels = {
    grow: 'Barra maior',
    fast: 'Barra mais rápida',
    smash: 'Rebatida poderosa',
    duplicate: 'Duplicata para cada jogador',
    invisible: 'Bola invisível',
    shrinkEnemy: 'Encolher adversário',
    slowEnemy: 'Desacelerar adversário'
};
const powerupDescriptions = {
    grow: 'Aumenta o tamanho da sua barra.',
    fast: 'Acelera o movimento da sua barra.',
    smash: 'A próxima rebatida acelera muito a bola.',
    duplicate: 'Cada rebatida cria uma bola para cada adversário.',
    invisible: 'A próxima rebatida torna a bola invisível.',
    shrinkEnemy: 'Diminui o tamanho da barra rival.',
    slowEnemy: 'Reduz a velocidade da barra rival.'
};

function resizeCanvas() {
    const minDim = Math.min(window.innerWidth * 0.9, window.innerHeight * 0.6);
    canvas.width = minDim;
    canvas.height = minDim;
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

// Clicar no botão com o mouse/touch
readyBtn.addEventListener('click', (e) => {
    e.preventDefault();
    socket.emit('toggleReady');
});

powerupBtn.addEventListener('click', () => {
    if (!selectedPowerup) return;
    if (localGameState && localGameState.status === 'POWERUP_PAUSE') {
        socket.emit('choosePowerup', { type: selectedPowerup, targetId: selectedTarget });
    }
});

targetSelect.addEventListener('change', () => {
    selectedTarget = targetSelect.value;
});

// --- CONTROLES DE TECLADO ---
const keys = {};

window.addEventListener('keydown', (e) => { 
    keys[e.code] = true; 
    
    // Evita que a barra de espaço role a página para baixo
    if (e.code === 'Space') {
        e.preventDefault();
    }
});

window.addEventListener('keyup', (e) => { 
    keys[e.code] = false; 

    if (['ArrowUp', 'ArrowDown', 'KeyW', 'KeyS'].includes(e.code)) {
        socket.emit('movePaddle', 0);
    }
    
    // Ativa/Desativa o "Pronto" ao soltar a Barra de Espaço
    if (e.code === 'Space') {
        if (localGameState && localGameState.status === 'LOBBY') {
            socket.emit('toggleReady');
        }
    }
});

function processInputs(timestamp) {
    if (timestamp - lastInputAt < inputInterval) return;
    lastInputAt = timestamp;

    if (keys['ArrowUp'] || keys['KeyW']) socket.emit('movePaddle', -1);
    if (keys['ArrowDown'] || keys['KeyS']) socket.emit('movePaddle', 1);
}

// --- CONTROLES DE TOUCH (MOBILE) ---
canvas.addEventListener('touchstart', (e) => {
    touchStartX = e.touches[0].clientY;
}, { passive: true });

canvas.addEventListener('touchmove', (e) => {
    if (!e.touches.length) return;
    const currentY = e.touches[0].clientY;
    const deltaY = currentY - touchStartX;
    if (Math.abs(deltaY) > 4) {
        socket.emit('movePaddle', deltaY > 0 ? 1 : -1);
        touchStartX = currentY;
    }
}, { passive: true });

canvas.addEventListener('touchend', () => {
    socket.emit('movePaddle', 0);
}, { passive: true });

// --- ATUALIZAÇÃO DO JOGO ---
socket.on('gameStateUpdate', (state) => {
    localGameState = state;
    updateUI(state);
});

function updateUI(state) {
    const totalPlayers = Object.keys(state.paddles).length;
    const myPaddle = state.paddles[socket.id];
    powerupMenu.style.display = state.status === 'POWERUP_PAUSE' && state.powerupChooser === socket.id
        ? 'block'
        : 'none';
    const uiSignature = `${state.status}|${state.N}|${Object.entries(state.paddles)
        .map(([id, paddle]) => `${id}:${paddle.index}:${paddle.score}:${paddle.ready}:${paddle.abilities.join(',')}`)
        .join('|')}|${state.powerupChooser}|${state.powerupOptions.join(',')}|${selectedPowerup}|${selectedTarget}`;

    if (uiSignature === lastUiSignature) return;
    lastUiSignature = uiSignature;

    playerCountEl.textContent = `Jogadores: ${totalPlayers} | Arena N=${state.N}`;
    
    if (state.status === 'PLAYING') {
        lobbyOverlay.style.display = 'none';
        readyBtn.style.display = 'block';
    } else if (state.status === 'POWERUP_PAUSE') {
        lobbyOverlay.style.display = 'flex';
        readyBtn.style.display = 'none';
        lobbyStatus.textContent = state.powerupChooser === socket.id
            ? 'Escolha sua habilidade'
            : 'Aguardando o jogador escolher uma habilidade';
    } else {
        lobbyOverlay.style.display = 'flex';
        readyBtn.style.display = 'block';
        lobbyStatus.textContent = 'Aguardando confirmações';
        if (myPaddle && myPaddle.ready) {
            readyBtn.textContent = 'AGUARDANDO OUTROS... (ESPAÇO)';
            readyBtn.classList.add('active');
        } else {
            readyBtn.textContent = 'ESTOU PRONTO! (ESPAÇO)';
            readyBtn.classList.remove('active');
        }
    }

    // Placares
    scoreboard.innerHTML = '';
    Object.entries(state.paddles).forEach(([id, p]) => {
        const isMe = id === socket.id;
        const card = document.createElement('div');
        card.className = 'score-card';
        card.style.borderColor = p.color;
        card.style.color = p.color;

        const readyTag = document.createElement('span');
        readyTag.className = `ready-badge ${p.ready ? 'is-ready' : ''}`;
        readyTag.textContent = p.ready ? 'PRONTO' : 'ESPERANDO';

        card.innerHTML = `<span>${isMe ? 'VOCÊ' : 'P' + (p.index + 1)}: ${p.score}pt</span>`;
        card.appendChild(readyTag);
        scoreboard.appendChild(card);
    });

    const availablePowerups = state.status === 'POWERUP_PAUSE' ? state.powerupOptions : [];
    const canChoose = state.status === 'POWERUP_PAUSE'
        && state.powerupChooser === socket.id
        && availablePowerups.length > 0;

    if (!availablePowerups.includes(selectedPowerup)) selectedPowerup = availablePowerups[0] || '';
    powerupOptions.innerHTML = '';
    availablePowerups.forEach((type) => {
        const option = document.createElement('button');
        option.type = 'button';
        option.className = `powerup-card${type === selectedPowerup ? ' selected' : ''}`;
        option.disabled = !canChoose;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', type === selectedPowerup ? 'true' : 'false');
        option.innerHTML = `<span class="powerup-icon">${powerupLabels[type].charAt(0)}</span><span class="powerup-copy"><strong>${powerupLabels[type]}</strong><small>${powerupDescriptions[type]}</small></span>`;
        option.addEventListener('click', () => {
            selectedPowerup = type;
            updateUI(state);
        });
        powerupOptions.appendChild(option);
    });

    powerupBtn.disabled = !canChoose || !selectedPowerup;
    const needsTarget = selectedPowerup === 'shrinkEnemy' || selectedPowerup === 'slowEnemy';
    targetSelect.innerHTML = '';
    const targets = Object.entries(state.paddles).filter(([id]) => id !== socket.id);
    targets.forEach(([id, paddle]) => {
        targetSelect.add(new Option(`P${paddle.index + 1}`, id));
    });
    if (!targets.some(([id]) => id === selectedTarget)) selectedTarget = targets[0]?.[0] || '';
    targetSelect.style.display = needsTarget ? 'block' : 'none';
    targetSelect.disabled = !canChoose;
    powerupBtn.textContent = 'ESCOLHER HABILIDADE';
    powerupBtn.disabled = !canChoose || !selectedPowerup || (needsTarget && !selectedTarget);
    document.getElementById('powerup-title').textContent = state.status === 'POWERUP_PAUSE'
        ? (state.powerupChooser === socket.id ? 'Escolha seu poder' : 'Poder em escolha')
        : 'Seu poder';
}

// --- RENDERIZAÇÃO (CANVAS) ---
function draw() {
    const timestamp = performance.now();
    processInputs(timestamp);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (!localGameState) {
        requestAnimationFrame(draw);
        return;
    }

    const scale = canvas.width / 580;
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;

    const toScreenX = (x) => cx + x * scale;
    const toScreenY = (y) => cy + y * scale;

    // 1. Desenhar Arestas
    localGameState.edges.forEach((edge) => {
        ctx.beginPath();
        ctx.moveTo(toScreenX(edge.p1.x), toScreenY(edge.p1.y));
        ctx.lineTo(toScreenX(edge.p2.x), toScreenY(edge.p2.y));
        ctx.strokeStyle = edge.isGoal ? 'rgba(255, 255, 255, 0.12)' : '#45a29e';
        ctx.lineWidth = edge.isGoal ? 2 : 5;
        ctx.stroke();
    });

    // 2. Desenhar Raquetes
    Object.entries(localGameState.paddles).forEach(([id, paddle]) => {
        const edge = localGameState.edges[paddle.index];
        if (!edge) return;

        const halfW = paddle.widthRatio / 2;
        const pStartRatio = Math.max(0, paddle.pos - halfW);
        const pEndRatio = Math.min(1, paddle.pos + halfW);

        const px1 = edge.p1.x + (edge.p2.x - edge.p1.x) * pStartRatio;
        const py1 = edge.p1.y + (edge.p2.y - edge.p1.y) * pStartRatio;
        const px2 = edge.p1.x + (edge.p2.x - edge.p1.x) * pEndRatio;
        const py2 = edge.p1.y + (edge.p2.y - edge.p1.y) * pEndRatio;

        ctx.beginPath();
        ctx.moveTo(toScreenX(px1), toScreenY(py1));
        ctx.lineTo(toScreenX(px2), toScreenY(py2));
        ctx.strokeStyle = paddle.color;
        ctx.lineWidth = 8;
        ctx.lineCap = 'round';
        ctx.shadowColor = paddle.color;
        ctx.shadowBlur = id === socket.id ? 12 : 4;
        ctx.stroke();
        ctx.shadowBlur = 0;
    });

    // 3. Desenhar Bola (Apenas durante a partida)
    if (localGameState.status === 'PLAYING') {
        localGameState.balls.forEach((ball) => {
            ctx.beginPath();
            ctx.arc(toScreenX(ball.x), toScreenY(ball.y), ball.radius * scale, 0, Math.PI * 2);
            const hasInvisibleOrigin = Number.isFinite(ball.invisibleStartX)
                && Number.isFinite(ball.invisibleStartY);
            const distanceFromHit = hasInvisibleOrigin
                ? Math.hypot(ball.x - ball.invisibleStartX, ball.y - ball.invisibleStartY)
                : 0;
            const visibility = hasInvisibleOrigin
                ? Math.max(0, 1 - Math.max(0, distanceFromHit - 45) / 90)
                : 1;
            ctx.globalAlpha = visibility;
            ctx.fillStyle = ball.color || '#66fcf1';
            ctx.shadowColor = ball.color || '#66fcf1';
            ctx.shadowBlur = 10 * visibility;
            ctx.fill();
            ctx.globalAlpha = 1;
            ctx.shadowBlur = 0;
        });
    }

    requestAnimationFrame(draw);
}

requestAnimationFrame(draw);