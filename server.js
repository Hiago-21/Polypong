const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

app.use(express.static('public'));

const PORT = process.env.PORT || 3000;
const ARENA_RADIUS = 230; // Raio seguro para não cortar a tela
const BASE_PADDLE_SIZE = 0.3;
const PADDLE_SPEED = 0.75;
const BALL_SPEED_INCREMENT = 1.03;
const MAX_BALL_SPEED = 12;
const INVISIBLE_START_DISTANCE = 45;
const POWERUP_TYPES = ['grow', 'fast', 'smash', 'duplicate', 'invisible', 'shrinkEnemy', 'slowEnemy'];
const POWERUP_INTERVAL = 10;

let players = []; 
let gameState = {
    status: 'LOBBY', // 'LOBBY' ou 'PLAYING'
    N: 0,
    vertices: [],
    edges: [],
    paddles: {},
    balls: [],
    powerups: [],
    lastHitter: null,
    rallyCount: 0,
    powerupChooser: null,
    powerupOptions: []
};

function updateArenaGeometry() {
    const N = Math.max(2, players.length);
    gameState.N = N;
    gameState.vertices = [];
    gameState.edges = [];

    if (N === 2) {
        // Quadra retangular: Laterais são gols; Topo e Base são paredes rígidas
        const w = 230, h = 180;
        gameState.vertices = [
            { x: -w, y: -h }, { x: w, y: -h }, // V0, V1 (Topo)
            { x: w, y: h },   { x: -w, y: h }   // V2, V3 (Base)
        ];
        
        gameState.edges = [
            // Aresta 0: Gol do Jogador 0 (Esquerda)
            { p1: gameState.vertices[3], p2: gameState.vertices[0], isGoal: true, ownerIndex: 0 },
            // Aresta 1: Gol do Jogador 1 (Direita)
            { p1: gameState.vertices[1], p2: gameState.vertices[2], isGoal: true, ownerIndex: 1 },
            // Aresta 2: Parede Superior
            { p1: gameState.vertices[0], p2: gameState.vertices[1], isGoal: false },
            // Aresta 3: Parede Inferior
            { p1: gameState.vertices[2], p2: gameState.vertices[3], isGoal: false }
        ];
    } else {
        // N >= 3: Polígono Regular
        const angleStep = (2 * Math.PI) / N;
        for (let i = 0; i < N; i++) {
            const angle = i * angleStep - Math.PI / 2;
            gameState.vertices.push({
                x: ARENA_RADIUS * Math.cos(angle),
                y: ARENA_RADIUS * Math.sin(angle)
            });
        }
        for (let i = 0; i < N; i++) {
            const nextIdx = (i + 1) % N;
            gameState.edges.push({
                p1: gameState.vertices[i],
                p2: gameState.vertices[nextIdx],
                isGoal: true,
                ownerIndex: i
            });
        }
    }

    // Atualiza raquetes mantendo o índice correto
    players.forEach((socketId, idx) => {
        if (!gameState.paddles[socketId]) {
            gameState.paddles[socketId] = {
                index: idx,
                pos: 0.5,
                widthRatio: BASE_PADDLE_SIZE,
                speedMultiplier: 1.0,
                direction: 0,
                abilities: [],
                score: 10,
                ready: false,
                color: getPlayerColor(idx)
            };
        } else {
            gameState.paddles[socketId].index = idx;
        }
    });
}

function getPlayerColor(index) {
    const colors = ['#1683FF', '#FF3030', '#FFD21F', '#20C968', '#8E44AD', '#FFFFFF', '#FF8C00', '#00D9FF'];
    return colors[index % colors.length];
}

function resetBall() {
    const speed = 3.5;
    const angle = Math.random() * Math.PI * 2;
    gameState.balls = [{
        x: 0,
        y: 0,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 7,
        color: gameState.lastHitter && gameState.paddles[gameState.lastHitter]
            ? gameState.paddles[gameState.lastHitter].color
            : '#66fcf1',
        invisibleStartX: null,
        invisibleStartY: null
    }];
}

function getLowestScoringPlayer() {
    return players.reduce((lowest, socketId) => {
        if (!lowest) return socketId;
        return gameState.paddles[socketId].score < gameState.paddles[lowest].score
            ? socketId
            : lowest;
    }, null);
}

function startPowerupPause() {
    gameState.powerupChooser = getLowestScoringPlayer();
    const chooser = gameState.paddles[gameState.powerupChooser];
    gameState.powerupOptions = POWERUP_TYPES.filter(type => !chooser.abilities.includes(type));
    if (gameState.powerupOptions.length === 0) {
        gameState.status = 'PLAYING';
        return;
    }
    gameState.status = 'POWERUP_PAUSE';
}

function choosePowerup(socketId, type, targetId) {
    if (gameState.status !== 'POWERUP_PAUSE' || gameState.powerupChooser !== socketId) return;
    if (!gameState.powerupOptions.includes(type)) return;

    const paddle = gameState.paddles[socketId];
    if (paddle.abilities.includes(type)) return;

    if (type === 'grow') {
        paddle.widthRatio = Math.min(BASE_PADDLE_SIZE + 0.2, paddle.widthRatio + 0.2);
    } else if (type === 'fast') {
        paddle.speedMultiplier = 1.8;
    } else if (type === 'shrinkEnemy' || type === 'slowEnemy') {
        if (!targetId || targetId === socketId || !players.includes(targetId)) return;
        const target = gameState.paddles[targetId];
        if (type === 'shrinkEnemy') target.widthRatio = Math.max(0.12, target.widthRatio - 0.12);
        if (type === 'slowEnemy') target.speedMultiplier = 0.55;
    }

    paddle.abilities.push(type);
    gameState.powerupChooser = null;
    gameState.powerupOptions = [];
    gameState.status = 'PLAYING';
}

function duplicateBallForOpponents(ball, paddle) {
    const speed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
    const ownerId = players[paddle.index];

    players.forEach((targetId, targetIndex) => {
        if (targetId === ownerId) return;
        const targetEdge = gameState.edges[targetIndex];
        if (!targetEdge) return;

        const targetX = (targetEdge.p1.x + targetEdge.p2.x) / 2;
        const targetY = (targetEdge.p1.y + targetEdge.p2.y) / 2;
        const directionX = targetX - ball.x;
        const directionY = targetY - ball.y;
        const directionLength = Math.sqrt(directionX * directionX + directionY * directionY) || 1;

        gameState.balls.push({
            x: ball.x,
            y: ball.y,
            vx: (directionX / directionLength) * speed,
            vy: (directionY / directionLength) * speed,
            radius: ball.radius,
            color: ball.color,
            invisibleStartX: ball.invisibleStartX,
            invisibleStartY: ball.invisibleStartY,
            isDuplicate: true
        });
    });

    ball.remove = true;
}

function applyBallHit(ball, paddle, canDuplicate = true) {
    gameState.lastHitter = players[paddle.index];
    ball.color = paddle.color;
    ball.invisibleStartX = null;
    ball.invisibleStartY = null;
    if (paddle.abilities.includes('smash')) {
        ball.vx *= 1.75;
        ball.vy *= 1.75;
    }
    if (paddle.abilities.includes('invisible')) {
        ball.invisibleStartX = ball.x;
        ball.invisibleStartY = ball.y;
    }
    if (canDuplicate && paddle.abilities.includes('duplicate')) {
        duplicateBallForOpponents(ball, paddle);
    }
}

function checkAllReady() {
    if (players.length < 2) return false;
    return players.every(id => gameState.paddles[id] && gameState.paddles[id].ready);
}

function updatePhysics() {
    players.forEach((socketId) => {
        const paddle = gameState.paddles[socketId];
        if (!paddle || paddle.direction === 0) return;

        const halfW = paddle.widthRatio / 2;
        const step = (PADDLE_SPEED / 60) * paddle.speedMultiplier * paddle.direction;
        paddle.pos = Math.max(halfW, Math.min(1 - halfW, paddle.pos + step));
    });

    if (gameState.status !== 'PLAYING') return;

    gameState.balls.forEach((ball) => {
        let nextX = ball.x + ball.vx;
        let nextY = ball.y + ball.vy;

        gameState.edges.forEach((edge) => {
            const dx = edge.p2.x - edge.p1.x;
            const dy = edge.p2.y - edge.p1.y;
            const edgeLenSq = dx * dx + dy * dy;
            const edgeLen = Math.sqrt(edgeLenSq);

            if (edgeLen === 0) return;

            let t = ((nextX - edge.p1.x) * dx + (nextY - edge.p1.y) * dy) / edgeLenSq;
            t = Math.max(0, Math.min(1, t));

            const closestX = edge.p1.x + t * dx;
            const closestY = edge.p1.y + t * dy;

            const distX = nextX - closestX;
            const distY = nextY - closestY;
            const distance = Math.sqrt(distX * distX + distY * distY);

            if (distance <= ball.radius) {
                let nx = -dy / edgeLen;
                let ny = dx / edgeLen;

                // Garante que a normal aponta para dentro
                if (nx * edge.p1.x + ny * edge.p1.y > 0) {
                    nx = -nx;
                    ny = -ny;
                }

                let isHitByPaddle = false;

                if (edge.isGoal) {
                    const ownerSocketId = players[edge.ownerIndex];
                    const paddle = gameState.paddles[ownerSocketId];

                    if (paddle) {
                        const halfW = paddle.widthRatio / 2;
                        if (t >= (paddle.pos - halfW) && t <= (paddle.pos + halfW)) {
                            isHitByPaddle = true;
                            if (ball.isDuplicate) {
                                const remainingDuplicates = gameState.balls.filter(candidate => candidate.isDuplicate && !candidate.remove).length;
                                if (remainingDuplicates > 1) {
                                    ball.remove = true;
                                } else {
                                    ball.isDuplicate = false;
                                    applyBallHit(ball, paddle, false);
                                }
                            } else {
                                applyBallHit(ball, paddle);
                            }
                        }
                    }
                }

                if (isHitByPaddle || !edge.isGoal) {
                    if (ball.remove) return;
                    const dot = ball.vx * nx + ball.vy * ny;
                    ball.vx = ball.vx - 2 * dot * nx;
                    ball.vy = ball.vy - 2 * dot * ny;

                    const currentSpeed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
                    const nextSpeed = Math.min(currentSpeed * BALL_SPEED_INCREMENT, MAX_BALL_SPEED);
                    ball.vx = (ball.vx / currentSpeed) * nextSpeed;
                    ball.vy = (ball.vy / currentSpeed) * nextSpeed;

                    ball.x = closestX + nx * (ball.radius + 2);
                    ball.y = closestY + ny * (ball.radius + 2);
                } else {
                    // Ponto perdido
                    const ownerSocketId = players[edge.ownerIndex];
                    if (gameState.paddles[ownerSocketId]) {
                        gameState.paddles[ownerSocketId].score -= 1;
                    }
                    gameState.rallyCount += 1;
                    if (gameState.rallyCount % POWERUP_INTERVAL === 0) startPowerupPause();
                    resetBall();
                }
            }
        });

        ball.x += ball.vx;
        ball.y += ball.vy;
    });

    gameState.balls = gameState.balls.filter(ball => !ball.remove);

    io.emit('gameStateUpdate', gameState);
}

setInterval(updatePhysics, 1000 / 60);

io.on('connection', (socket) => {
    players.push(socket.id);
    gameState.status = 'LOBBY'; // Retorna ao lobby para reajustar polígono
    updateArenaGeometry();
    io.emit('gameStateUpdate', gameState);

    socket.on('toggleReady', () => {
        if (gameState.paddles[socket.id]) {
            gameState.paddles[socket.id].ready = !gameState.paddles[socket.id].ready;
            
            if (checkAllReady()) {
                gameState.status = 'PLAYING';
                resetBall();
            }
            io.emit('gameStateUpdate', gameState);
        }
    });

    socket.on('movePaddle', (dir) => {
        const paddle = gameState.paddles[socket.id];
        if (paddle) {
            const orientation = gameState.N === 2 && paddle.index === 0 ? -1 : 1;
            paddle.direction = Math.max(-1, Math.min(1, dir)) * orientation;
        }
    });

    socket.on('choosePowerup', ({ type, targetId }) => {
        choosePowerup(socket.id, type, targetId);
        io.emit('gameStateUpdate', gameState);
    });

    socket.on('disconnect', () => {
        players = players.filter(id => id !== socket.id);
        delete gameState.paddles[socket.id];
        gameState.status = 'LOBBY';
        gameState.rallyCount = 0;
        gameState.balls = [];
        gameState.powerupChooser = null;
        gameState.powerupOptions = [];
        
        // Reseta o estado "Ready" dos jogadores restantes ao mudar a sala
        Object.values(gameState.paddles).forEach(p => p.ready = false);
        
        updateArenaGeometry();
        io.emit('gameStateUpdate', gameState);
    });
});

server.listen(PORT, () => {
    console.log(`Servidor PolyPong rodando em http://localhost:${PORT}`);
});