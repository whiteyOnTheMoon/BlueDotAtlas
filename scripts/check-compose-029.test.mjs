import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewCompose } from './check-compose-029.mjs';

const valid = (mode = 'base') => {
  const x = {
    name: 'bluedotatlas',
    networks: { edge: {}, private_db: { internal: true } },
    services: {
      db: { networks: { private_db: {} }, mem_limit: 512 * 1024 ** 2,
        cpus: 0.25, volumes: [{ type: 'bind', source: '/home/ap/www/blueDotAtlas/.data/pgdata', target: '/var/lib/postgresql/data' }] },
      web: { networks: { edge: {}, private_db: {} }, mem_limit: 384 * 1024 ** 2,
        cpus: 0.25, read_only: true, cap_drop: ['ALL'],
        depends_on: { db: { condition: 'service_healthy' } } },
      worker: { networks: { private_db: {} }, mem_limit: 1024 * 1024 ** 2,
        cpus: 0.5, read_only: true, profiles: ['future-renderer'], cap_drop: ['ALL'] },
      migrate: { networks: { private_db: {} }, profiles: ['maintenance'] },
    },
  };
  if (mode === 'loopback') {
    x.services.web.ports = [{ host_ip: '127.0.0.1', target: 3000, published: '18029' }];
  }
  if (mode === 'tunnel') {
    x.secrets = { bda_tunnel_token: { file: '/tmp/private-synthetic-token' } };
    x.services.cloudflared = {
      profiles: ['future-tunnel'], user: '1000:1000', networks: { edge: {} },
      mem_limit: 128 * 1024 ** 2, cpus: 0.1, read_only: true,
      cap_drop: ['ALL'], depends_on: { web: { condition: 'service_healthy' } },
      command: ['tunnel', '--no-autoupdate', 'run', '--token-file', '/run/secrets/bda_tunnel_token'],
      secrets: [{ source: 'bda_tunnel_token' }],
      image: 'cloudflare/cloudflared:ci-placeholder',
    };
  }
  return x;
};

test('base Compose has no host ports, internal DB, disabled worker', () => {
  assert.deepEqual(reviewCompose(valid('base'), 'base'), []);
});
test('local-only overlay permits exactly one loopback-only web port', () => {
  assert.deepEqual(reviewCompose(valid('loopback'), 'loopback'), []);
});
test('Cloudflare variant has zero host ports and private token file', () => {
  assert.deepEqual(reviewCompose(valid('tunnel'), 'tunnel'), []);
});
test('rejects public web and DB ports, private network leak, worker startup', () => {
  const x = valid('loopback');
  x.services.db.ports = [{ host_ip: '0.0.0.0', target: 5432 }];
  x.networks.private_db.internal = false;
  x.services.web.ports[0].host_ip = '0.0.0.0';
  x.services.worker.profiles = [];
  assert.ok(reviewCompose(x, 'loopback').length >= 4);
});
test('rejects resource, host networking and privileged Docker access', () => {
  const x = valid('base');
  x.services.web.mem_limit = 2 * 1024 ** 3;
  x.services.db.cpus = 2;
  x.services.worker.privileged = true;
  x.services.db.network_mode = 'host';
  assert.ok(reviewCompose(x, 'base').length >= 4);
});
test('rejects public tunnel origin, direct DB edge, missing token-file and weak caps', () => {
  const x = valid('tunnel');
  x.services.web.ports = [{ host_ip: '127.0.0.1', target: 3000 }];
  x.services.cloudflared.networks.private_db = {};
  x.services.cloudflared.command = ['tunnel', 'run', '--token', 'BAD'];
  x.services.cloudflared.cap_drop = [];
  assert.ok(reviewCompose(x, 'tunnel').length >= 4);
});
test('tunnel file secret must be accessible only under a reviewed nonroot UID:GID', () => {
  const x = valid('tunnel');
  delete x.services.cloudflared.user;
  assert.ok(reviewCompose(x, 'tunnel').some(error => error.includes('nonroot numeric')));
  x.services.cloudflared.user = '0:0';
  assert.ok(reviewCompose(x, 'tunnel').some(error => error.includes('nonroot numeric')));
});

test('tunnel service cannot be implicitly enabled in plain base', () => {
  assert.ok(reviewCompose(valid('tunnel'), 'base').length >= 1);
});

test('DB data must stay in the project-local ./.data/pgdata bind mount (DEC-077)', () => {
  const x = valid('base');
  x.services.db.volumes = [{ type: 'volume', source: 'bda_pgdata', target: '/var/lib/postgresql/data' }];
  assert.ok(reviewCompose(x, 'base').some(error => error.includes('.data/pgdata')));
  x.services.db.volumes = [{ type: 'bind', source: '/srv/elsewhere', target: '/var/lib/postgresql/data' }];
  assert.ok(reviewCompose(x, 'base').some(error => error.includes('.data/pgdata')));
});

test('DEC-153 media overlay: shared private library, media worker without internet', () => {
  const lib = { type: 'bind', source: '/home/ap/www/blueDotAtlas/.data/media-library', target: '/bda-library' };
  const withMedia = () => {
    const x = valid('tunnel');
    x.services.web.volumes = [lib];
    x.services.web.environment = { BDA_MEDIA_LIBRARY: 'TRUE' };
    x.services.media = {
      networks: { private_db: {} }, mem_limit: 512 * 1024 ** 2, cpus: 0.5, read_only: true,
      cap_drop: ['ALL'], security_opt: ['no-new-privileges:true'], user: '1000:1000',
      environment: { BDA_MEDIA_LIBRARY: 'TRUE', NODE_ENV: 'production' }, volumes: [lib],
      depends_on: { db: { condition: 'service_healthy' } },
      command: ['node', 'apps/worker/dist/run-media-103.js'],
    };
    return x;
  };
  assert.deepEqual(reviewCompose(withMedia(), 'tunnel'), []);
  const internet = withMedia();
  internet.services.media.networks.edge = {};
  assert.match(reviewCompose(internet, 'tunnel').join(), /never the internet/);
  const host = withMedia();
  host.services.web.volumes = [{ ...lib, source: '/home/ap' }];
  assert.match(reviewCompose(host, 'tunnel').join(), /only \.\/\.data\/media-library/);
  const alone = valid('base');
  alone.services.web.volumes = [lib];
  assert.match(reviewCompose(alone, 'base').join(), /without the media worker/);
  const root = withMedia();
  delete root.services.media.user;
  assert.match(reviewCompose(root, 'tunnel').join(), /numeric non-root/);
  const other = withMedia();
  other.services.media.command = ['node', 'apps/worker/dist/run-046.js'];
  assert.match(reviewCompose(other, 'tunnel').join(), /only the 103 upload checker/);
});

test('DEC-155 media-fetch: internet and database, library, worker image without ffmpeg', () => {
  const lib = { type: 'bind', source: '/home/ap/www/blueDotAtlas/.data/media-library', target: '/bda-library' };
  const withFetch = () => {
    const x = valid('tunnel');
    x.services.web.volumes = [lib];
    x.services.web.environment = { BDA_MEDIA_LIBRARY: 'TRUE' };
    const hardened = {
      mem_limit: 256 * 1024 ** 2, cpus: 0.25, read_only: true, cap_drop: ['ALL'],
      security_opt: ['no-new-privileges:true'], user: '1000:1000',
      environment: { BDA_MEDIA_LIBRARY: 'TRUE', NODE_ENV: 'production' }, volumes: [lib],
      depends_on: { db: { condition: 'service_healthy' } },
    };
    x.services.media = { ...hardened, networks: { private_db: {} }, command: ['node', 'apps/worker/dist/run-media-103.js'] };
    x.services['media-fetch'] = {
      ...hardened, build: { target: 'worker' }, networks: { edge: {}, private_db: {} },
      command: ['node', 'apps/worker/dist/run-media-fetch-105.js'],
    };
    return x;
  };
  assert.deepEqual(reviewCompose(withFetch(), 'tunnel'), []);
  const ffmpeg = withFetch();
  ffmpeg.services['media-fetch'].build.target = 'worker046';
  assert.match(reviewCompose(ffmpeg, 'tunnel').join(), /without ffmpeg/);
  const alone = withFetch();
  delete alone.services.media;
  assert.match(reviewCompose(alone, 'tunnel').join(), /needs the media worker/);
  const extra = withFetch();
  extra.services['media-fetch'].networks.other = {};
  assert.match(reviewCompose(extra, 'tunnel').join(), /exactly the internet/);
  const big = withFetch();
  big.services['media-fetch'].mem_limit = 1024 ** 3;
  assert.match(reviewCompose(big, 'tunnel').join(), /strict memory/);
  const cmd = withFetch();
  cmd.services['media-fetch'].command = ['node', 'apps/worker/dist/run-media-103.js'];
  assert.match(reviewCompose(cmd, 'tunnel').join(), /only the 105 cache downloader/);
});
