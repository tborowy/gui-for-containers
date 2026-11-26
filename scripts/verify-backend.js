const Docker = require('dockerode');

async function verify() {
  console.log('Testing Dockerode connection to /var/run/docker.sock...');
  const docker = new Docker({ socketPath: '/var/run/docker.sock' });

  // 1. Ping
  await docker.ping();
  console.log('✔ Ping successful!');

  // 2. Version
  const version = await docker.version();
  console.log(`✔ Docker Engine Version: ${version.Version} (API: ${version.ApiVersion})`);

  // 3. Info
  const info = await docker.info();
  console.log(`✔ Operating System: ${info.OperatingSystem}, Containers: ${info.Containers}, Running: ${info.ContainersRunning}`);

  // 4. Containers
  const containers = await docker.listContainers({ all: true });
  console.log(`✔ Found ${containers.length} containers:`);
  for (const c of containers.slice(0, 5)) {
    const name = (c.Names && c.Names[0]) || c.Id;
    const project = c.Labels ? c.Labels['com.docker.compose.project'] : null;
    console.log(`   - ${name} (State: ${c.State}, Compose Project: ${project || 'none'})`);
  }

  // 5. Images
  const images = await docker.listImages();
  console.log(`✔ Found ${images.length} images`);

  // 6. Volumes
  const volumes = await docker.listVolumes();
  console.log(`✔ Found ${volumes.Volumes ? volumes.Volumes.length : 0} volumes`);

  // 7. Networks
  const networks = await docker.listNetworks();
  console.log(`✔ Found ${networks.length} networks`);

  console.log('\nAll native Docker daemon checks passed successfully!');
}

verify().catch((err) => {
  console.error('Verification failed:', err);
  process.exit(1);
});
