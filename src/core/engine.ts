/**
 * Render engine: WebGL renderer, scene, camera, cinematic post chain
 * (bloom), frame loop with fps tracking and hidden-tab/workspace pause.
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { AdaptiveRenderBudget, type RenderQualityTier } from './renderBudget';
import { renderThreadDecision, type RenderThreadDecision } from './renderThread';

export type FrameCallback = (dt: number, elapsed: number) => void;

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly canvas: HTMLCanvasElement;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private callbacks: FrameCallback[] = [];
  private clock = new THREE.Clock();
  private running = false;
  private viewportWidth = 0;
  private viewportHeight = 0;
  private frames = 0;
  private fpsAccum = 0;
  private readonly renderBudget = new AdaptiveRenderBudget();
  readonly renderPlacement: RenderThreadDecision = renderThreadDecision();
  fps = 60;

  get qualityTier(): RenderQualityTier { return this.renderBudget.tier; }
  get pixelRatio(): number { return this.renderer.getPixelRatio(); }

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setClearColor(0x020409, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.01, 120);
    this.camera.position.set(0, 0.6, 4.4);

    const renderPass = new RenderPass(this.scene, this.camera);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.75, 0.82);
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.resize();
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clock.stop();
      else this.resumeClock();
    });
  }

  private drawableViewport(): { width: number; height: number } | null {
    const width = window.innerWidth, height = window.innerHeight;
    // CSS-hidden same-origin workspaces retain a visible document and their
    // last window dimensions. They must not spend render or simulation time.
    if (document.hidden || width <= 0 || height <= 0 || !Number.isFinite(width) || !Number.isFinite(height)) return null;
    const frame = window.frameElement;
    if (frame && frame.getClientRects().length === 0) return null;
    return { width, height };
  }

  private resumeClock(): void {
    if (this.clock.running) return;
    const elapsed = this.clock.elapsedTime;
    this.clock.start();
    this.clock.elapsedTime = elapsed;
  }

  private applyPresentation(): void {
    this.bloom.strength = this.renderBudget.bloomStrength();
    this.resize();
  }

  private resize(): void {
    const viewport = this.drawableViewport();
    if (!viewport) return;
    const { width: w, height: h } = viewport;
    this.viewportWidth = w; this.viewportHeight = h;
    const dpr = Math.min(window.devicePixelRatio || 1, this.renderBudget.pixelRatioCap());
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  onFrame(cb: FrameCallback): () => void {
    this.callbacks.push(cb);
    return () => { this.callbacks = this.callbacks.filter(value => value !== cb); };
  }

  /** Optional presentation-only pass, before output encoding. No data authority. */
  addViewPass(pass: Pass): () => void {
    this.composer.insertPass(pass, this.composer.passes.length - 1);
    return () => { this.composer.removePass(pass); };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.clock.start();
    const loop = () => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      const viewport = this.drawableViewport();
      if (!viewport) { this.clock.stop(); return; }
      this.resumeClock();
      if (viewport.width !== this.viewportWidth || viewport.height !== this.viewportHeight) this.resize();
      const dt = Math.min(this.clock.getDelta(), 0.1);
      const elapsed = this.clock.elapsedTime;
      for (const cb of this.callbacks) cb(dt, elapsed);
      this.composer.render();
      this.fpsAccum += dt;
      this.frames++;
      if (this.fpsAccum >= 0.5) {
        const sampleSeconds = this.fpsAccum;
        this.fps = this.frames / this.fpsAccum;
        this.frames = 0;
        this.fpsAccum = 0;
        if (this.renderBudget.observe(this.fps, sampleSeconds)) this.applyPresentation();
      }
    };
    requestAnimationFrame(loop);
  }
}
