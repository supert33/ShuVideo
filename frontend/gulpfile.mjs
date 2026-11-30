import gulp from 'gulp';
import { build as viteBuild } from 'vite';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATIC_DIR = path.resolve(__dirname, '../static');

/**
 * Step 1: Clean previous static build artifacts
 */
export async function clean() {
  await fs.mkdir(STATIC_DIR, { recursive: true });
  const entries = await fs.readdir(STATIC_DIR);
  for (const entry of entries) {
    await fs.rm(path.join(STATIC_DIR, entry), { recursive: true, force: true });
  }
}

/**
 * Step 2: Compile React + Three.js + GSAP application via Vite
 */
export async function compileReact() {
  await viteBuild({
    root: __dirname,
    configFile: path.join(__dirname, 'vite.config.js'),
    logLevel: 'info',
  });
}

/**
 * Step 3: Post-process index.html and static bundle for local Python server compatibility
 */
export async function postProcessStatic() {
  const indexPath = path.join(STATIC_DIR, 'index.html');
  let html = await fs.readFile(indexPath, 'utf-8');
  // Ensure paths work both as /static/* and /* on the local Python server
  html = html
    .replace(/href="\/style\.css"/g, 'href="/static/style.css"')
    .replace(/src="\/app\.js"/g, 'src="/static/app.js"');
  await fs.writeFile(indexPath, html, 'utf-8');
}

/**
 * Step 4: Verify static output files exist and are non-empty
 */
export async function verifyBundle() {
  const requiredFiles = ['index.html', 'app.js', 'style.css'];
  for (const file of requiredFiles) {
    const fullPath = path.join(STATIC_DIR, file);
    const stat = await fs.stat(fullPath);
    if (!stat.size) {
      throw new Error(`Build verification failed: ${file} is empty.`);
    }
    console.log(`[Gulp Verify] ${file} -> ${(stat.size / 1024).toFixed(1)} KB`);
  }
}

export const build = gulp.series(clean, compileReact, postProcessStatic, verifyBundle);

export function watch() {
  gulp.watch(['src/**/*', 'index.html'], build);
}

export default build;
