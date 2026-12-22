// Publica a versão gerada por `npm run dist` num lugar que o Nexus consulta para se atualizar:
//
//   node scripts/publish-update.mjs <pasta-de-destino>
//
// Copia o instalador (release/<nome>-<versão>-instalador.exe) para a pasta e grava, por último, o `nexus-update.json`
// com a versão, o nome do arquivo e o SHA-512 dele. A versão vem do package.json: suba-a antes de rodar `npm run dist`,
// senão o app não enxerga nada de novo. No fim, apaga os instaladores antigos da pasta de destino e de release/: ficam
// só a versão publicada e a anterior. Se a pasta for servida por um endereço HTTPS, basta apontar o Nexus para ele.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { artifactBase, loadBranding } from './branding.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MANIFEST_NAME = 'nexus-update.json';

/** SHA-512 (hex) de um arquivo, lido em partes. */
export async function sha512File(file) {
  const hash = createHash('sha512');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** Manifesto de uma versão, a partir do instalador que já está no disco. */
export async function buildManifest({ version, installer, now = new Date() }) {
  return {
    version,
    file: path.basename(installer),
    sha512: await sha512File(installer),
    releasedAt: now.toISOString(),
  };
}

/** Copia o instalador e só então grava o manifesto (que o app lê), de forma atômica. Devolve o manifesto. */
export async function publish({ installer, version, destDir, now = new Date() }) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Versão inválida no package.json: ${version}`);
  if (!fs.existsSync(installer)) throw new Error(`Instalador não encontrado: ${installer}. Rode "npm run dist" antes.`);
  fs.mkdirSync(destDir, { recursive: true });
  const target = path.join(destDir, path.basename(installer));
  fs.copyFileSync(installer, `${target}.parcial`);
  fs.renameSync(`${target}.parcial`, target);
  const manifest = await buildManifest({ version, installer: target, now });
  const tmp = path.join(destDir, `${MANIFEST_NAME}.parcial`);
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmp, path.join(destDir, MANIFEST_NAME));
  return manifest;
}

const compareVersions = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

/**
 * Apaga os instaladores antigos (e os .blockmap deles) de uma pasta: ficam a versão publicada e a anterior a ela.
 * Só mexe em "<base>-X.Y.Z-instalador.exe"; versões mais novas que a publicada e qualquer outro arquivo ficam.
 * Um arquivo que não dá para apagar (em uso, por exemplo) é pulado. Devolve os nomes apagados.
 */
export function pruneInstallers({ dir, base, version }) {
  if (!fs.existsSync(dir)) return [];
  const prefix = `${base}-`;
  const older = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith(prefix))
    .map((name) => ({
      name,
      version: /^(\d+\.\d+\.\d+)-instalador\.exe(\.blockmap)?$/.exec(name.slice(prefix.length))?.[1],
    }))
    .filter((f) => f.version && compareVersions(f.version, version) < 0);
  const previous = older
    .map((f) => f.version)
    .sort(compareVersions)
    .at(-1);
  const removed = [];
  for (const { name, version: v } of older) {
    if (v === previous) continue;
    try {
      fs.rmSync(path.join(dir, name));
      removed.push(name);
    } catch (err) {
      console.warn(`Não deu para apagar ${name}: ${err.message}`);
    }
  }
  return removed;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dest = process.argv[2];
  if (!dest) {
    console.error('Uso: node scripts/publish-update.mjs <pasta-de-destino>');
    process.exit(1);
  }
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const base = artifactBase(loadBranding());
  const installer = path.join(root, 'release', `${base}-${version}-instalador.exe`);
  publish({ installer, version, destDir: path.resolve(dest) })
    .then((m) => {
      console.log(`Publicado ${m.file} (versão ${m.version}) em ${path.resolve(dest)}`);
      for (const dir of [path.resolve(dest), path.join(root, 'release')]) {
        const removed = pruneInstallers({ dir, base, version });
        if (removed.length) console.log(`Apagados ${removed.length} arquivos de versões antigas em ${dir}`);
      }
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
