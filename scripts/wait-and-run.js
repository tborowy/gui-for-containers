const { spawn } = require('child_process');
const http = require('http');

function checkVite() {
  return new Promise((resolve) => {
    const req = http.get('http://localhost:5173', (res) => {
      resolve(true);
    });
    req.on('error', () => {
      resolve(false);
    });
    req.end();
  });
}

async function start() {
  console.log('Waiting for Vite server at http://localhost:5173 ...');
  let ready = false;
  for (let i = 0; i < 40; i++) {
    ready = await checkVite();
    if (ready) break;
    await new Promise((r) => setTimeout(r, 500));
  }

  if (!ready) {
    console.error('Timed out waiting for Vite server.');
    process.exit(1);
  }

  // Ensure electron bundles exist
  const fs = require('fs');
  const path = require('path');
  while (!fs.existsSync(path.join(__dirname, '../dist-electron/main.js')) || !fs.existsSync(path.join(__dirname, '../dist-electron/preload.js'))) {
    await new Promise((r) => setTimeout(r, 200));
  }

  console.log('Vite server and electron bundles are ready! Launching Electron...');
  const electron = require('electron');
  const child = spawn(electron, ['.', '--no-sandbox'], {
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'development', VITE_DEV_SERVER_URL: 'http://localhost:5173' },
  });

  child.on('close', (code) => {
    process.exit(code || 0);
  });
}

start();
