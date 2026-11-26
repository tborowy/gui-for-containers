const esbuild = require('esbuild');

async function watch() {
  const ctxMain = await esbuild.context({
    entryPoints: ['electron/main.ts'],
    bundle: true,
    platform: 'node',
    target: 'node22',
    external: ['electron', 'dockerode', 'tar-fs'],
    outfile: 'dist-electron/main.js',
    sourcemap: true,
  });

  const ctxPreload = await esbuild.context({
    entryPoints: ['electron/preload.ts'],
    bundle: true,
    platform: 'node',
    target: 'node22',
    external: ['electron'],
    outfile: 'dist-electron/preload.js',
    sourcemap: true,
  });

  await ctxMain.rebuild();
  await ctxPreload.rebuild();
  console.log('✔ Electron main and preload bundled successfully into dist-electron/');

  await ctxMain.watch();
  await ctxPreload.watch();
  console.log('Watching electron source files for changes...');
}

watch().catch((err) => {
  console.error('watch-electron failed:', err);
  process.exit(1);
});
