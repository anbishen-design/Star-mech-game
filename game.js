/* =========================================================================
 *  STAR MECH · 星甲对决   —— 复古像素风双机甲对战 Demo
 *  -------------------------------------------------------------------------
 *  代码结构（按模块分区，便于按需裁剪）：
 *    1. CONFIG   数值配置（血量 / 速度 / 攻击帧数据）
 *    2. UTIL     工具函数（夹取、随机、AABB）
 *    3. INPUT    键盘输入（按住检测 + 单次按下队列）
 *    4. SFX      WebAudio 程序化芯片音效（无需音频素材）
 *    5. ENTITY   Mech / Bolt / Particle / FloatText
 *    6. COMBAT   命中判定、伤害与防御结算
 *    7. AI       简单状态机对手
 *    8. RENDER   像素绘制（场景 / 机甲 / 特效）
 *    9. UI       血条 / 能量 / 计时 / 标题 / 结算
 *   10. LOOP     固定步长主循环（60Hz 逻辑）
 *
 *  所有美术资源均由代码在 480x270 的低分辨率画布上逐像素绘制，
 *  再由 CSS 放大 3 倍并关闭插值，形成「像素」观感。
 * ========================================================================= */
(() => {
  'use strict';

  /* ======================= 1. CONFIG ======================= */
  const VIEW = { w: 320, h: 180 };
  const GROUND_Y = 146;                 // 地面高度（角色脚底 y）
  const ARENA = { left: 26, right: 294 }; // 角色可移动范围

  const CFG = {
    maxHp: 100,
    maxEnergy: 100,

    gravity: 0.52,
    moveSpeed: 1.5,
    jumpPower: -7.2,

    regen: 0.3,          // 每帧能量回复
    hitstun: 12,         // 受击硬直帧
    invuln: 8,           // 受击后无敌帧

    // 近战光刃
    slash: { startup: 7, active: 5, recover: 9, cost: 10, dmg: 9, reach: 32, range: 34 },

    // 能量射击
    shoot: { startup: 6, recover: 10, cost: 12, dmg: 6, speed: 5.4, life: 120 },

    // 防御
    blockDrain: 0.45,    // 举盾每帧消耗能量
    blockMul: 0.15,      // 招架后剩余伤害比例
    guardBreakStun: 28,

    roundTime: 60,       // 单局秒数
    roundWin: 2,         // 两胜制
  };

  /* ======================= 2. UTIL ======================= */
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rand = (a, b) => a + Math.random() * (b - a);
  const randi = (a, b) => Math.floor(rand(a, b + 1));
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const sign = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);

  function aabb(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  const FONT = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",monospace';

  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  /** 像素矩形：所有坐标取整，保证 1px 对齐 */
  function R(x, y, w, h, c) {
    ctx.fillStyle = c;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }
  /** 带透明度的像素矩形 */
  function RA(x, y, w, h, c, a) {
    ctx.globalAlpha = a;
    R(x, y, w, h, c);
    ctx.globalAlpha = 1;
  }
  /** 像素文字 */
  function TXT(str, x, y, size, color, align = 'left', weight = 'bold') {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    ctx.fillStyle = color;
    ctx.fillText(str, Math.round(x), Math.round(y));
  }

  /* ======================= 3. INPUT ======================= */
  const KEYS = {
    p1: { left: 'KeyA', right: 'KeyD', jump: 'KeyW', slash: 'KeyJ', shoot: 'KeyK', block: 'KeyL' },
    p2: { left: 'ArrowLeft', right: 'ArrowRight', jump: 'ArrowUp', slash: 'Digit1', shoot: 'Digit2', block: 'Digit3' },
  };

  const Input = {
    down: Object.create(null),
    pressed: [],
    init() {
      window.addEventListener('keydown', (e) => {
        if (!this.down[e.code]) this.pressed.push(e.code);
        this.down[e.code] = true;
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
        Sfx.unlock();
      });
      window.addEventListener('keyup', (e) => { this.down[e.code] = false; });
      window.addEventListener('blur', () => { this.down = Object.create(null); });
    },
    was(code) { return this.pressed.indexOf(code) >= 0; },
    any(codes) { return codes.some((c) => this.pressed.indexOf(c) >= 0); },
    endFrame() { this.pressed.length = 0; },
  };

  /* ======================= 4. SFX ======================= */
  const Sfx = {
    ac: null,
    unlock() {
      if (!this.ac) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ac = new AC();
      }
      if (this.ac && this.ac.state === 'suspended') this.ac.resume();
    },
    tone(freq, dur, type = 'square', vol = 0.05, to = null) {
      if (!this.ac) return;
      const t = this.ac.currentTime;
      const o = this.ac.createOscillator();
      const g = this.ac.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      if (to) o.frequency.exponentialRampToValueAtTime(Math.max(40, to), t + dur);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(this.ac.destination);
      o.start(t);
      o.stop(t + dur + 0.02);
    },
    noise(dur, vol = 0.06, freq = 900) {
      if (!this.ac) return;
      const ac = this.ac;
      const len = Math.floor(ac.sampleRate * dur);
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = ac.createBufferSource();
      src.buffer = buf;
      const f = ac.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = freq;
      const g = ac.createGain();
      g.gain.value = vol;
      src.connect(f).connect(g).connect(ac.destination);
      src.start();
    },
    jump() { this.tone(320, 0.1, 'square', 0.035, 620); },
    swing() { this.noise(0.1, 0.05, 2400); },
    shoot() { this.tone(760, 0.09, 'sawtooth', 0.045, 220); },
    hit() { this.noise(0.12, 0.09, 500); this.tone(150, 0.1, 'square', 0.04, 70); },
    guard() { this.tone(1100, 0.08, 'square', 0.035, 1500); },
    ko() { this.tone(180, 0.5, 'sawtooth', 0.06, 60); },
    win() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.tone(f, 0.16, 'square', 0.05), i * 110)); },
    start() { [392, 523, 659].forEach((f, i) => setTimeout(() => this.tone(f, 0.12, 'square', 0.05), i * 80)); },
  };

  /* ======================= 5. ENTITY ======================= */
  let particles = [];
  let floats = [];
  let bolts = [];

  class Particle {
    constructor(x, y, vx, vy, life, color, size = 2, g = 0.18) {
      this.x = x; this.y = y; this.vx = vx; this.vy = vy;
      this.life = life; this.max = life; this.color = color; this.size = size; this.g = g;
    }
    update() {
      this.x += this.vx; this.y += this.vy;
      this.vy += this.g; this.vx *= 0.98;
      this.life--;
    }
    draw() {
      RA(this.x, this.y, this.size, this.size, this.color, Math.min(1, (this.life / this.max) * 1.6));
    }
  }

  class FloatText {
    constructor(x, y, text, color, size = 8) {
      this.x = x; this.y = y; this.text = text; this.color = color; this.size = size;
      this.life = 34; this.max = 34; this.vy = -0.55;
    }
    update() { this.y += this.vy; this.vy *= 0.94; this.life--; }
    draw() {
      ctx.globalAlpha = Math.min(1, this.life / 16);
      TXT(this.text, this.x, this.y, this.size, this.color, 'center');
      ctx.globalAlpha = 1;
    }
  }

  class Bolt {
    constructor(x, y, vx, owner, pal) {
      this.x = x; this.y = y; this.vx = vx;
      this.owner = owner; this.pal = pal;
      this.life = CFG.shoot.life;
      this.w = 9; this.h = 4;
    }
    get box() { return { x: this.x - 4, y: this.y - 2, w: 9, h: 4 }; }
    update() {
      this.x += this.vx;
      this.life--;
      if (this.life % 2 === 0) {
        particles.push(new Particle(this.x - this.vx * 2, this.y + rand(-1, 1), rand(-0.3, 0.3), rand(-0.3, 0.3), 10, this.pal.bolt, 1, 0));
      }
    }
    draw() {
      const p = this.pal;
      RA(this.x - this.vx * 2.4, this.y - 1, 8, 2, p.bolt, 0.35);
      RA(this.x - this.vx * 1.2, this.y - 2, 7, 4, p.bolt, 0.7);
      R(this.x - 2, this.y - 1, 7, 3, p.glow);
      R(this.x + 1, this.y, 4, 1, '#ffffff');
    }
  }

  const PAL1 = {
    body: '#2e6fc4', light: '#9ad7ff', dark: '#12294f', accent: '#43a9e6',
    glow: '#6ff2ff', blade: '#9df8ff', bolt: '#7fe9ff',
    hp: '#4fc3ff', energy: '#4fd8ff', name: '苍穹', tag: 'AZURE',
  };
  const PAL2 = {
    body: '#c33a24', light: '#ffb27a', dark: '#4a150f', accent: '#e8703c',
    glow: '#ffd166', blade: '#ff9a45', bolt: '#ffa050',
    hp: '#ff7a5c', energy: '#ffb03d', name: '赤炎', tag: 'CRIMSON',
  };

  class Mech {
    constructor(id, pal, x, facing) {
      this.id = id;
      this.pal = pal;
      this.name = pal.name;
      this.tag = pal.tag;
      this.wins = 0;
      this.foe = null;
      this.intent = { left: false, right: false, jump: false, slash: false, shoot: false, block: false };
      this.ai = { t: 0, cd: 0, blockCd: 0, hold: 0 };
      this.reset(x, facing);
    }

    reset(x, facing) {
      this.x = x;
      this.y = GROUND_Y;
      this.vx = 0;
      this.vy = 0;
      this.onGround = true;
      this.facing = facing;
      this.hp = CFG.maxHp;
      this.hpLag = CFG.maxHp;
      this.energy = CFG.maxEnergy;
      this.action = null;
      this.blocking = false;
      this.hitstun = 0;
      this.invuln = 0;
      this.hurtFlash = 0;
      this.walkPhase = 0;
      this.moving = false;
      this.dead = false;
      this.deathT = 0;
      this.guardLock = 0;
    }

    get alive() { return this.hp > 0; }

    hurtbox() { return { x: this.x - 9, y: this.y - 34, w: 18, h: 34 }; }

    slashBox() {
      const reach = CFG.slash.reach;
      return {
        x: this.facing > 0 ? this.x + 4 : this.x - 4 - reach,
        y: this.y - 36,
        w: reach,
        h: 30,
      };
    }

    // -------- 每帧逻辑（固定步长 1 帧） --------
    update() {
      if (this.hpLag > this.hp) this.hpLag = Math.max(this.hp, this.hpLag - 0.8);
      else this.hpLag = this.hp;
      if (this.hurtFlash > 0) this.hurtFlash--;
      if (this.invuln > 0) this.invuln--;
      if (this.guardLock > 0) this.guardLock--;

      if (!this.alive) {
        this.dead = true;
        this.deathT++;
        this.blocking = false;
        this.moving = false;
        return;
      }

      // 受击硬直：无法行动
      if (this.hitstun > 0) {
        this.hitstun--;
        this.blocking = false;
        this.moving = false;
        this.physics();
        return;
      }

      // 攻击中
      if (this.action) {
        const a = this.action;
        a.t++;
        if (a.type === 'slash') {
          const s = CFG.slash;
          if (a.t === s.startup) Sfx.swing();
          if (a.t >= s.startup + s.active + s.recover) this.action = null;
        } else {
          const s = CFG.shoot;
          if (!a.fired && a.t >= s.startup) {
            a.fired = true;
            this.fireBolt();
          }
          if (a.t >= s.startup + s.recover) this.action = null;
        }
        this.blocking = false;
        this.physics();
        return;
      }

      const it = this.intent;
      const foe = this.foe;

      // 未举盾时自动面向对手
      if (this.onGround && foe) this.facing = sign(foe.x - this.x) || this.facing;

      // 防御
      const wantBlock = it.block && this.energy > 2 && this.guardLock <= 0;
      this.blocking = wantBlock;
      if (this.blocking) {
        this.energy = Math.max(0, this.energy - CFG.blockDrain);
        if (this.energy <= 0) {
          this.blocking = false;
          this.guardLock = 40;
          this.hitstun = CFG.guardBreakStun;
          floats.push(new FloatText(this.x, this.y - 46, '破防!', '#ffd166', 9));
          Sfx.guard();
        }
      }

      // 水平移动
      let dir = 0;
      if (it.left) dir -= 1;
      if (it.right) dir += 1;
      if (this.blocking) dir *= 0.35;
      this.moving = dir !== 0;
      if (dir !== 0) {
        this.x += dir * CFG.moveSpeed * (this.onGround ? 1 : 0.92);
        if (this.onGround) this.walkPhase += 0.24;
      } else if (this.onGround) {
        this.walkPhase += (Math.round(this.walkPhase / Math.PI) * Math.PI - this.walkPhase) * 0.2;
      }
      this.x = clamp(this.x, ARENA.left, ARENA.right);

      // 起跳
      if (it.jump && this.onGround && !this.blocking) {
        this.vy = CFG.jumpPower;
        this.onGround = false;
        Sfx.jump();
        for (let i = 0; i < 6; i++) {
          particles.push(new Particle(this.x + rand(-6, 6), this.y - 1, rand(-1.4, 1.4), rand(-1.2, -0.2), 18, '#3b5680', 1, 0.05));
        }
      }

      // 攻击输入
      if (!this.blocking) {
        if (it.slash && this.energy >= CFG.slash.cost) this.startAction('slash');
        else if (it.shoot && this.energy >= CFG.shoot.cost) this.startAction('shoot');
      }

      // 能量回复
      if (!this.blocking && !this.action) this.energy = Math.min(CFG.maxEnergy, this.energy + CFG.regen);

      this.physics();
    }

    physics() {
      this.y += this.vy;
      this.vy += CFG.gravity;
      if (this.y >= GROUND_Y) {
        if (!this.onGround && this.vy > 2.5) {
          for (let i = 0; i < 5; i++) {
            particles.push(new Particle(this.x + rand(-8, 8), GROUND_Y - 1, rand(-1.2, 1.2), rand(-0.8, -0.1), 14, '#2c4266', 1, 0.06));
          }
        }
        this.y = GROUND_Y;
        this.vy = 0;
        this.onGround = true;
      } else {
        this.onGround = false;
      }
      this.x += this.vx;
      this.vx *= 0.86;
      this.x = clamp(this.x, ARENA.left, ARENA.right);
    }

    startAction(type) {
      if (type === 'slash') {
        this.energy -= CFG.slash.cost;
        this.action = { type, t: 0, hit: false, dir: this.facing };
      } else {
        this.energy -= CFG.shoot.cost;
        this.action = { type, t: 0, fired: false, dir: this.facing };
      }
    }

    fireBolt() {
      const dir = this.action.dir || this.facing;
      bolts.push(new Bolt(this.x + dir * 16, this.y - 24, dir * CFG.shoot.speed, this, this.pal));
      Sfx.shoot();
      for (let i = 0; i < 4; i++) {
        particles.push(new Particle(this.x + dir * 18, this.y - 24, dir * rand(0.5, 1.8), rand(-0.6, 0.6), 8, '#ffffff', 1, 0));
      }
      this.x -= dir * 0.8; // 后坐力
    }

    /** 受击结算；src 为攻击来源（角色或子弹） */
    takeHit(src, dmg, knock, isBolt) {
      if (!this.alive || this.invuln > 0) return false;

      const srcX = src.x;
      const facingAttacker = (srcX - this.x) * this.facing > 0;
      const blocked = this.blocking && facingAttacker;

      if (blocked) {
        // 招架：伤害大幅削减，消耗能量
        const real = isBolt ? 0 : Math.max(1, Math.round(dmg * CFG.blockMul));
        this.hp = Math.max(0, this.hp - real);
        this.energy = Math.max(0, this.energy - 5);
        this.vx = (this.x - srcX > 0 ? 1 : -1) * knock * 0.3;
        this.hurtFlash = 3;
        Game.shake = Math.max(Game.shake, 2);
        Sfx.guard();
        sparks(this.x + this.facing * 10, this.y - 22, 8, ['#8ff4ff', '#ffffff', '#4aa8ff'], 1.8);
        floats.push(new FloatText(this.x, this.y - 44, 'GUARD', '#8ff4ff', 7));
        if (this.hp <= 0) this.die();
        return true;
      }

      this.hp = Math.max(0, this.hp - dmg);
      this.hitstun = CFG.hitstun;
      this.invuln = CFG.invuln;
      this.hurtFlash = 6;
      this.action = null;
      this.blocking = false;
      this.vx = (this.x - srcX > 0 ? 1 : -1) * knock;
      Game.shake = Math.max(Game.shake, 3.4);
      Sfx.hit();
      sparks(this.x, this.y - 22, 10, ['#ffffff', '#ffd166', this.pal.light], 2.4);
      floats.push(new FloatText(this.x, this.y - 42, '-' + dmg, '#ff5f5f', 9));
      if (this.hp <= 0) this.die();
      return true;
    }

    die() {
      this.dead = true;
      this.deathT = 0;
      this.blocking = false;
      this.action = null;
      this.hitstun = 0;
      Sfx.ko();
      sparks(this.x, this.y - 18, 22, ['#ffffff', '#ffd166', '#ff7a3d', this.pal.light], 3.2);
      Game.shake = 8;
    }
  }

  /* ======================= 6. COMBAT ======================= */
  function sparks(x, y, n, colors, spread) {
    for (let i = 0; i < n; i++) {
      particles.push(new Particle(
        x, y,
        rand(-spread, spread), rand(-spread, spread * 0.6),
        randi(10, 24), pick(colors), randi(1, 3), 0.14
      ));
    }
  }

  function resolveHits() {
    for (const m of mechs) {
      const a = m.action;
      if (!a || a.type !== 'slash') continue;
      const s = CFG.slash;
      if (a.t < s.startup || a.t >= s.startup + s.active || a.hit) continue;
      const foe = m.foe;
      if (!foe || !foe.alive) continue;
      if (aabb(m.slashBox(), foe.hurtbox())) {
        a.hit = true;
        foe.takeHit(m, s.dmg, 2.6, false);
        Game.shake = Math.max(Game.shake, 5);
        sparks(m.x + m.facing * 22, m.y - 24, 6, ['#ffffff', m.pal.blade], 2);
      }
    }
  }

  function updateBolts() {
    for (let i = bolts.length - 1; i >= 0; i--) {
      const b = bolts[i];
      b.update();
      const foe = b.owner.foe;
      let dead = b.life <= 0 || b.x < -20 || b.x > VIEW.w + 20;
      if (!dead && foe && foe.alive && aabb(b.box, foe.hurtbox())) {
        foe.takeHit(b, CFG.shoot.dmg, 1.6, true);
        sparks(b.x, b.y, 6, [b.pal.bolt, '#ffffff'], 1.6);
        dead = true;
      }
      if (dead) bolts.splice(i, 1);
    }
  }

  /** 两个机甲不能重叠 */
  function separate() {
    const dx = p2.x - p1.x;
    const min = 18;
    if (Math.abs(dx) < min) {
      const push = (min - Math.abs(dx)) * 0.5 * (sign(dx) || 1);
      p1.x = clamp(p1.x - push, ARENA.left, ARENA.right);
      p2.x = clamp(p2.x + push, ARENA.left, ARENA.right);
    }
  }

  function updateEffects() {
    for (let i = particles.length - 1; i >= 0; i--) {
      particles[i].update();
      if (particles[i].life <= 0) particles.splice(i, 1);
    }
    for (let i = floats.length - 1; i >= 0; i--) {
      floats[i].update();
      if (floats[i].life <= 0) floats.splice(i, 1);
    }
  }

  /* ======================= 7. AI ======================= */
  function updateAI(m) {
    const it = m.intent;
    it.left = it.right = it.jump = it.slash = it.shoot = it.block = false;

    if (Game.scene !== 'fight' || Game.introT > 0 || !m.alive || !m.foe.alive) return;

    const foe = m.foe;
    const ai = m.ai;
    if (ai.t > 0) ai.t--;
    if (ai.blockCd > 0) ai.blockCd--;
    if (ai.hold > 0) ai.hold--;
    if (ai.cd > 0) ai.cd--;

    const dx = foe.x - m.x;
    const dist = Math.abs(dx);
    const dir = sign(dx) || 1;

    // 反应 1：对手近战起手 → 有概率举盾
    if (foe.action && foe.action.type === 'slash' && foe.action.t <= 4 && dist < 66 && ai.blockCd <= 0) {
      if (Math.random() < 0.6) {
        it.block = true;
        ai.hold = 20;
        ai.blockCd = 45;
        return;
      }
    }
    // 反应 2：能量弹接近 → 有概率举盾
    if (ai.blockCd <= 0) {
      for (const b of bolts) {
        if (b.owner === foe && sign(m.x - b.x) === sign(b.vx) && Math.abs(m.x - b.x) < 110) {
          if (Math.random() < 0.4) {
            it.block = true;
            ai.hold = 14;
            ai.blockCd = 50;
            return;
          }
          break;
        }
      }
    }
    if (ai.hold > 0) { it.block = true; return; }  // 保持格挡姿态

    if (ai.t > 0) return;
    ai.t = 7 + Math.floor(Math.random() * 9);

    const canAtk = ai.cd <= 0;
    if (dist > 120) {
      // 远距离：拉近或射击
      if (canAtk && m.energy > 55 && Math.random() < 0.5) { it.shoot = true; ai.cd = 30; }
      else { it.left = dir < 0; it.right = dir > 0; }
    } else if (dist > 54) {
      if (Math.random() < 0.62) { it.left = dir < 0; it.right = dir > 0; }
      else if (canAtk && m.energy > 60) { it.shoot = true; ai.cd = 30; }
    } else {
      // 近身：劈砍为主，偶尔拉开
      const r = Math.random();
      if (canAtk && m.energy >= CFG.slash.cost && r < 0.62) {
        it.slash = true;
        ai.cd = 32 + Math.floor(Math.random() * 22);
      } else if (r < 0.76) { it.left = dir < 0; it.right = dir > 0; }
      else if (r < 0.9 && canAtk && m.energy >= CFG.shoot.cost) { it.shoot = true; ai.cd = 30; }
      else it.jump = true;
    }

    // 不要把自己贴死在边界
    if (m.x < ARENA.left + 26) it.right = true;
    if (m.x > ARENA.right - 26) it.left = true;
  }

  function applyHumanIntent(m, map) {
    const d = Input.down;
    const it = m.intent;
    it.left = !!d[map.left];
    it.right = !!d[map.right];
    it.jump = !!d[map.jump];
    it.slash = !!d[map.slash];
    it.shoot = !!d[map.shoot];
    it.block = !!d[map.block];
  }

  function clearIntent(m) {
    const it = m.intent;
    it.left = it.right = it.jump = it.slash = it.shoot = it.block = false;
  }

  /* ======================= 世界实例 ======================= */
  const p1 = new Mech(1, PAL1, 104, 1);
  const p2 = new Mech(2, PAL2, 216, -1);
  p1.foe = p2;
  p2.foe = p1;
  const mechs = [p1, p2];

  /* ======================= 星域背景数据 ======================= */
  const stars = [];
  for (let i = 0; i < 110; i++) {
    stars.push({
      x: Math.random() * VIEW.w,
      y: Math.random() * 132,
      r: Math.random() < 0.14 ? 2 : 1,
      p: Math.random() * 6.28,
      s: 0.5 + Math.random() * 1.6,
    });
  }

  /* ======================= 9. GAME ======================= */
  const Game = {
    scene: 'title',   // title | fight | roundEnd | matchEnd
    mode: 1,          // 1=单人(AI) 2=双人
    round: 1,
    timer: CFG.roundTime * 60,
    introT: 0,
    endT: 0,
    shake: 0,
    tick: 0,
    inputLock: 0,
    roundWinner: null,
    timeout: false,
    help: false,

    /* ---------- 流程控制 ---------- */
    startMatch(mode) {
      this.mode = mode;
      this.round = 1;
      p1.wins = 0;
      p2.wins = 0;
      this.help = false;
      Sfx.start();
      this.startRound();
    },

    startRound() {
      p1.reset(104, 1);
      p2.reset(216, -1);
      bolts = [];
      particles = [];
      floats = [];
      this.timer = CFG.roundTime * 60;
      this.introT = 96;
      this.endT = 0;
      this.roundWinner = null;
      this.scene = 'fight';
    },

    endRound(timeout) {
      this.scene = 'roundEnd';
      this.endT = 0;
      this.timeout = !!timeout;
      let winner = null;
      if (p1.alive && !p2.alive) winner = p1;
      else if (p2.alive && !p1.alive) winner = p2;
      else if (timeout) {
        if (p1.hp > p2.hp) winner = p1;
        else if (p2.hp > p1.hp) winner = p2;
      }
      this.roundWinner = winner;
      if (winner) {
        winner.wins++;
        Sfx.win();
      }
      clearIntent(p1);
      clearIntent(p2);
    },

    /** 标题界面：两个机甲在两侧对望 */
    poseTitle() {
      p1.x = 58; p1.y = GROUND_Y; p1.facing = 1; p1.moving = false; p1.blocking = false;
      p2.x = 262; p2.y = GROUND_Y; p2.facing = -1; p2.moving = false; p2.blocking = false;
    },

    /* ---------- 每帧逻辑 ---------- */
    step() {
      this.tick++;
      if (this.shake > 0.2) this.shake *= 0.86;
      else this.shake = 0;

      switch (this.scene) {
        case 'title': this.updateTitle(); break;
        case 'fight': this.updateFight(); break;
        case 'roundEnd': this.updateRoundEnd(); break;
        case 'matchEnd': this.updateMatchEnd(); break;
      }
      updateEffects();
    },

    updateTitle() {
      if (this.inputLock > 0) this.inputLock--;
      if (this.help) {
        if (Input.any(['KeyH', 'Escape', 'Enter', 'Space'])) this.help = false;
        return;
      }
      if (this.inputLock > 0) return;
      if (Input.any(['Digit1', 'Enter', 'Space'])) return this.startMatch(1);
      if (Input.was('Digit2')) return this.startMatch(2);
      if (Input.was('KeyH')) this.help = true;
    },

    updateFight() {
      if (this.introT > 0) {
        this.introT--;
        if (this.introT === 40) Sfx.tone(440, 0.12, 'square', 0.06, 660);
        return;
      }
      applyHumanIntent(p1, KEYS.p1);
      if (this.mode === 1) updateAI(p2);
      else applyHumanIntent(p2, KEYS.p2);

      p1.update();
      p2.update();
      separate();
      resolveHits();
      updateBolts();
      this.timer--;

      if (!p1.alive || !p2.alive) return this.endRound(false);
      if (this.timer <= 0) return this.endRound(true);
    },

    updateRoundEnd() {
      clearIntent(p1);
      clearIntent(p2);
      p1.update();
      p2.update();
      updateBolts();
      this.endT++;
      if (this.endT > 130) {
        if (this.roundWinner && this.roundWinner.wins >= CFG.roundWin) {
          this.scene = 'matchEnd';
          this.endT = 0;
        } else {
          this.round++;
          this.startRound();
        }
      }
    },

    updateMatchEnd() {
      clearIntent(p1);
      clearIntent(p2);
      p1.update();
      p2.update();
      if (Input.any(['Enter', 'Space', 'KeyR', 'Escape'])) {
        this.scene = 'title';
        this.inputLock = 14;
        p1.reset(104, 1);
        p2.reset(216, -1);
        this.poseTitle();
        bolts = []; particles = []; floats = [];
      }
    },

    /* ---------- 渲染 ---------- */
    render() {
      ctx.save();
      // 屏幕震动只作用于世界层
      if (this.shake > 0) {
        ctx.translate(rand(-this.shake, this.shake), rand(-this.shake, this.shake) * 0.6);
      }
      drawBackground(this.tick);
      drawGround(this.tick);

      // 角色（后面的先画，避免遮挡问题）
      drawMech(p1);
      drawMech(p2);

      for (const b of bolts) b.draw();
      for (const p of particles) p.draw();
      for (const f of floats) f.draw();

      ctx.restore();

      // UI 层不受震动影响
      if (this.scene !== 'title') drawHUD();
      if (this.scene === 'fight' && this.introT > 0) drawIntro();
      if (this.scene === 'roundEnd') drawRoundEnd();
      if (this.scene === 'matchEnd') drawMatchEnd();
      if (this.scene === 'title') drawTitle();
      if (this.help) drawHelp();
    },
  };

  /* ======================= 8. RENDER ======================= */
  function drawBackground(t) {
    // 天空：复古分层色带
    const bands = ['#05070f', '#070b1a', '#0a1026', '#0d1530', '#111a3a', '#141f43'];
    const bh = GROUND_Y / bands.length;
    for (let i = 0; i < bands.length; i++) R(0, i * bh, VIEW.w, bh + 1, bands[i]);

    // 星空
    for (const s of stars) {
      const a = 0.25 + Math.abs(Math.sin(t * 0.02 * s.s + s.p)) * 0.75;
      RA(s.x, s.y, s.r, s.r, s.r > 1 ? '#bfe4ff' : '#7fa6d8', a);
    }

    // 远星环（画在星球后面）
    const px = 244, py = 48, pr = 30;
    for (let y = -13; y <= 13; y += 2) {
      const k = 1 - (y * y) / (13 * 13);
      if (k <= 0) continue;
      const w = Math.sqrt(k) * 56;
      RA(px - w, py + y, w * 2, 2, '#4b3d7d', 0.5);
    }
    // 星球（逐行扫描线绘制，保持像素锯齿）
    for (let y = -pr; y < pr; y += 2) {
      const w = Math.sqrt(Math.max(0, pr * pr - y * y));
      R(px - w, py + y, w * 2, 2, '#241d4a');
      if (y > -10 && y < 10) RA(px - w * 0.85, py + y, w * 1.7, 2, '#3a2f6b', 0.85);
    }
    RA(px - 17, py - 17, 13, 4, '#6d5aa8', 0.35);

    // 远景空间站剪影
    const structs = [
      [8, 82, 34, 64], [40, 106, 15, 40], [258, 92, 40, 54], [300, 114, 16, 32],
    ];
    for (const [sx, sy, sw, sh] of structs) {
      R(sx, sy, sw, sh, '#0a1124');
      for (let wy = sy + 6; wy < sy + sh - 4; wy += 10) {
        for (let wx = sx + 4; wx < sx + sw - 4; wx += 8) {
          if ((wx + wy) % 3 === 0) RA(wx, wy, 2, 2, '#2f6f9e', 0.5);
        }
      }
    }
    // 地平线光晕
    RA(0, 112, VIEW.w, 34, '#0b4a7a', 0.18);
  }

  function drawGround(t) {
    R(0, GROUND_Y, VIEW.w, VIEW.h - GROUND_Y, '#080d19');
    R(0, GROUND_Y, VIEW.w, 2, '#22375c');
    R(0, GROUND_Y + 2, VIEW.w, 1, '#16233c');

    // 地面网格
    for (let x = 0; x < VIEW.w; x += 16) RA(x, GROUND_Y + 3, 1, VIEW.h - GROUND_Y - 3, '#101a2e', 0.9);
    for (let y = GROUND_Y + 12; y < VIEW.h; y += 12) RA(0, y, VIEW.w, 1, '#101a2e', 0.9);

    // 竞技场边界光柱
    for (const bx of [ARENA.left - 8, ARENA.right + 6]) {
      R(bx, GROUND_Y - 26, 2, 26, '#1d63a8');
      RA(bx - 2, GROUND_Y - 30, 6, 4, '#5fd0ff', 0.8);
      RA(bx - 4, GROUND_Y - 34, 10, 46, '#2f8fd8', 0.12);
    }
    // 场地高亮线
    RA(ARENA.left - 8, GROUND_Y + 1, ARENA.right - ARENA.left + 16, 1, '#3fa9ff', 0.55 + 0.15 * Math.sin(t * 0.05));

    // 前景护栏
    R(0, VIEW.h - 14, VIEW.w, 14, '#0b1220');
    R(0, VIEW.h - 14, VIEW.w, 1, '#1c2b45');
    for (let x = 6; x < VIEW.w; x += 22) {
      R(x, VIEW.h - 13, 3, 13, '#101b2e');
      RA(x, VIEW.h - 13, 1, 13, '#25405f', 0.7);
    }
  }

  /* ---------- 机甲绘制 ---------- */
  function drawMech(m) {
    const p = m.pal;
    const t = Game.tick;

    // 地面投影
    const airK = clamp(1 - (GROUND_Y - m.y) / 90, 0.35, 1);
    RA(m.x - 13 * airK, GROUND_Y - 3, 26 * airK, 4, '#000000', 0.4 * airK);

    const walking = m.moving && m.onGround && !m.action;
    const swing = walking ? Math.sin(m.walkPhase) * 2.2 : 0;
    const liftF = walking ? Math.max(0, Math.sin(m.walkPhase)) * 2 : 0;
    const liftB = walking ? Math.max(0, -Math.sin(m.walkPhase)) * 2 : 0;
    const breathe = Math.sin(t * 0.06) * 0.6;
    const bob = walking ? -Math.abs(Math.sin(m.walkPhase * 2)) * 1.2 : breathe;

    ctx.save();
    ctx.translate(Math.round(m.x), Math.round(m.y));
    if (m.facing < 0) ctx.scale(-1, 1);
    if (m.dead) {
      const k = Math.min(1, m.deathT / 22);
      ctx.rotate(-Math.PI / 2 * k);
      ctx.globalAlpha = 1;
    }

    const by = bob;

    // ---- 腿部 ----
    R(-7 + swing * 0.8, -13 - liftB, 5, 13, p.dark);
    R(-8 + swing * 0.8, -2 - liftB, 7, 2, p.dark);
    R(0 - swing * 0.8, -13 - liftF, 5, 13, p.body);
    R(0 - swing * 0.8, -2 - liftF, 7, 2, p.light);

    // ---- 髋 / 躯干 ----
    R(-7, -16 + by, 14, 4, p.dark);
    R(-7, -27 + by, 14, 12, p.body);
    R(-7, -27 + by, 3, 12, p.dark);            // 侧面阴影
    R(-4, -26 + by, 8, 3, p.light);            // 胸甲高光
    R(-6, -20 + by, 11, 2, p.dark);            // 腰线
    // 能量核心
    const corePulse = 0.6 + 0.4 * Math.sin(t * 0.12);
    RA(-1, -24 + by, 4, 4, m.hurtFlash > 0 ? '#ffffff' : p.glow, corePulse);

    // ---- 肩甲 ----
    R(-10, -28 + by, 4, 6, p.accent);
    R(5, -28 + by, 4, 6, p.accent);
    R(-10, -28 + by, 4, 1, p.light);
    R(5, -28 + by, 4, 1, p.light);

    // ---- 头部 ----
    R(-4, -34 + by, 9, 7, p.body);
    R(-4, -34 + by, 9, 1, p.light);
    R(1, -32 + by, 5, 2, m.hurtFlash > 0 ? '#ffffff' : p.glow);  // 面甲
    R(-4, -34 + by, 2, 7, p.dark);
    R(-3, -37 + by, 1, 3, p.dark);   // 天线
    R(-3, -38 + by, 1, 1, p.glow);

    // ---- 后臂 ----
    R(-9, -26 + by, 3, 9, p.dark);
    R(-9, -18 + by, 3, 2, p.accent);

    // ---- 前臂 / 武器 ----
    R(6, -26 + by, 3, 7, p.body);

    if (m.action && m.action.type === 'slash') {
      drawSlashFx(m, by);
    } else if (m.action && m.action.type === 'shoot') {
      // 抬枪 + 枪口闪光
      R(8, -24 + by, 8, 3, p.dark);
      R(15, -24 + by, 2, 2, p.light);
      R(7, -22 + by, 3, 5, p.body);
      if (m.action.fired && m.action.t < CFG.shoot.startup + 3) {
        RA(17, -25 + by, 6, 5, '#ffffff', 0.9);
        RA(22, -24 + by, 5, 3, p.bolt, 0.6);
      }
    } else {
      // 待机短枪
      R(8, -23 + by, 6, 2, p.dark);
      R(13, -24 + by, 2, 2, p.light);
      R(9, -21 + by, 3, 4, p.body);
    }

    // ---- 举盾 ----
    if (m.blocking) {
      const pulse = 0.45 + 0.35 * Math.sin(t * 0.35);
      ctx.globalAlpha = pulse * 0.9;
      for (let a = -1.25; a <= 1.25; a += 0.11) {
        R(11 + Math.cos(a) * 3, -22 + Math.sin(a) * 16, 3, 3, '#8ff4ff');
      }
      ctx.globalAlpha = 0.14 + pulse * 0.16;
      R(9, -36, 6, 32, '#8ff4ff');
      ctx.globalAlpha = 1;
    }

    // ---- 推进器火焰 ----
    if (!m.onGround && m.vy < 0) {
      const f = 1 + Math.random();
      RA(-6, -14 + by, 3, 3 + f * 2, '#ffd166', 0.7);
      RA(-6, -12 + by + 3, 3, 2, '#ff7a3d', 0.5);
    }

    ctx.restore();
  }

  /** 光刃挥砍：角度随动作帧变化 */
  function drawSlashFx(m, by) {
    const s = CFG.slash;
    const t = m.action.t;
    const p = m.pal;
    let ang;
    if (t < s.startup) {
      const k = t / s.startup;
      ang = -2.5 + k * 1.0;            // 举刀蓄力
    } else if (t < s.startup + s.active) {
      const k = (t - s.startup) / s.active;
      ang = -1.5 + k * 2.1;            // 挥下
    } else {
      ang = 0.6 - (t - s.startup - s.active) / s.recover * 0.4;
    }

    const hx = 9, hy = -22 + by;
    const charging = t < s.startup;

    // 残影
    if (!charging) {
      for (let g = 1; g <= 2; g++) {
        ctx.globalAlpha = 0.22 / g;
        blade(hx, hy, ang - 0.32 * g, 20, p.blade);
      }
      ctx.globalAlpha = 1;
    }
    // 刀身
    blade(hx, hy, ang, 20, p.blade);
    // 护手
    R(hx - 1, hy - 2, 4, 4, '#cfd8e8');

    if (charging) {
      // 蓄力火花
      RA(hx + 2, hy - 22, 2, 2, '#ffffff', 0.6);
      RA(hx - 2, hy - 18, 2, 2, p.blade, 0.5);
    }
  }

  function blade(hx, hy, ang, len, color) {
    const cx = Math.cos(ang), cy = Math.sin(ang);
    for (let i = 3; i < len; i += 2) {
      const x = hx + cx * i;
      const y = hy + cy * i;
      R(x, y, 2, 2, i > len - 5 ? '#ffffff' : color);
      if (i < len - 8) RA(x, y, 2, 2, '#ffffff', 0.35);
    }
  }

  /* ======================= 9. UI ======================= */
  function drawSegBar(x, y, w, h, ratio, dir, col, dim, lagRatio) {
    const slot = 5, sw = 4;
    const n = Math.floor(w / slot);
    const lit = Math.round(n * clamp(ratio, 0, 1));
    const lag = lagRatio === undefined ? 0 : Math.round(n * clamp(lagRatio, 0, 1));
    for (let i = 0; i < n; i++) {
      const sx = dir > 0 ? x + i * slot : x + w - sw - i * slot;
      const c = i < lit ? col : (i < lag ? '#7a2a36' : dim);
      R(sx, y, sw, h, c);
    }
  }

  function drawPanel(m, x, y, w, dir) {
    const nameX = dir > 0 ? x + 2 : x + w - 2;
    TXT(m.name, nameX, y, 9, '#e2eeff', dir > 0 ? 'left' : 'right');
    TXT(m.tag, dir > 0 ? x + 23 : x + w - 23, y + 3, 6, '#6d84a8', dir > 0 ? 'left' : 'right');

    // 胜场提示
    for (let i = 0; i < CFG.roundWin; i++) {
      const px = dir > 0 ? x + w - 8 - i * 9 : x + 8 + i * 9;
      R(px, y + 2, 6, 6, i < m.wins ? '#ffcf5c' : '#22345a');
    }

    // HP
    R(x - 1, y + 11, w + 2, 8, '#0a1120');
    drawSegBar(x, y + 12, w, 6, m.hp / CFG.maxHp, dir, m.pal.hp, '#1c2a44', m.hpLag / CFG.maxHp);

    // 能量
    R(x - 1, y + 20, w + 2, 5, '#0a1120');
    drawSegBar(x, y + 21, w, 3, m.energy / CFG.maxEnergy, dir, m.pal.energy, '#16233c');
  }

  function drawHUD() {
    RA(0, 0, VIEW.w, 40, '#04070e', 0.62);
    R(0, 40, VIEW.w, 1, '#1a2740');

    drawPanel(p1, 10, 6, 116, 1);
    drawPanel(p2, VIEW.w - 10 - 116, 6, 116, -1);

    // 计时
    const sec = Math.max(0, Math.ceil(Game.timer / 60));
    const low = sec <= 10 && Game.scene === 'fight';
    const c = low ? (Game.tick % 30 < 15 ? '#ff5b5b' : '#ffb0b0') : '#e8f4ff';
    TXT(String(sec).padStart(2, '0'), VIEW.w / 2, 6, 15, c, 'center');
    TXT('ROUND ' + Game.round, VIEW.w / 2, 26, 6, '#7d93b8', 'center');
    R(VIEW.w / 2 - 21, 5, 1, 22, '#1a2740');
    R(VIEW.w / 2 + 20, 5, 1, 22, '#1a2740');
  }

  function drawIntro() {
    const k = 96 - Game.introT;
    let text = 'ROUND ' + Game.round;
    let color = '#9fe6ff';
    let size = 15;
    let alpha = 1;
    if (k > 56) {
      text = 'FIGHT!';
      color = '#ffd166';
      size = 20;
    }
    if (k < 12) alpha = k / 12;
    ctx.globalAlpha = clamp(alpha, 0, 1);
    TXT(text, VIEW.w / 2, 76, size, color, 'center');
    ctx.globalAlpha = 1;
    // 上下装饰线
    const lw = 44 + Math.sin(Game.tick * 0.1) * 8;
    RA(VIEW.w / 2 - lw, 70, lw * 2, 1, '#4aa8ff', 0.5);
    RA(VIEW.w / 2 - lw, 100, lw * 2, 1, '#4aa8ff', 0.5);
  }

  function drawRoundEnd() {
    RA(0, 68, VIEW.w, 40, '#04070e', 0.72);
    R(0, 68, VIEW.w, 1, '#1d3557');
    R(0, 107, VIEW.w, 1, '#1d3557');
    const title = Game.timeout ? 'TIME UP' : 'K.O.';
    TXT(title, VIEW.w / 2, 72, 14, '#ffd166', 'center');
    let sub = '平局';
    let col = '#9fb4d0';
    if (Game.roundWinner) {
      sub = Game.roundWinner.name + ' 获胜';
      col = Game.roundWinner.pal.hp;
    }
    TXT(sub, VIEW.w / 2, 92, 9, col, 'center');
  }

  function drawMatchEnd() {
    RA(0, 0, VIEW.w, VIEW.h, '#04070e', 0.62);
    const w = Game.roundWinner;
    TXT('VICTORY', VIEW.w / 2, 44, 22, '#ffd166', 'center');
    TXT((w ? w.name : '') + '  赢得比赛', VIEW.w / 2, 74, 9, w ? w.pal.hp : '#fff', 'center');
    TXT(p1.wins + ' - ' + p2.wins, VIEW.w / 2, 88, 12, '#e8f4ff', 'center');
    if (Math.floor(Game.tick / 30) % 2 === 0) {
      TXT('按 R / Enter 返回标题', VIEW.w / 2, 112, 7, '#8fa8c8', 'center');
    }
  }

  function drawTitle() {
    RA(0, 0, VIEW.w, VIEW.h, '#04070e', 0.55);

    // 标题
    TXT('STAR MECH', VIEW.w / 2 + 2, 22, 20, '#0a2a4a', 'center');
    TXT('STAR MECH', VIEW.w / 2, 20, 20, '#eaf6ff', 'center');
    TXT('星  甲  对  决', VIEW.w / 2, 42, 9, '#6ff2ff', 'center');
    RA(VIEW.w / 2 - 64, 56, 128, 1, '#2f8fd8', 0.8);
    RA(VIEW.w / 2 - 40, 58, 80, 1, '#2f8fd8', 0.35);

    // 菜单
    const items = [
      ['1', '单人模式 · 挑战 AI', '#6ff2ff'],
      ['2', '双人模式 · 同屏对战', '#ff9a45'],
      ['H', '操作说明', '#8fa8c8'],
    ];
    items.forEach(([k, label, c], i) => {
      const y = 96 + i * 15;
      R(VIEW.w / 2 - 74, y - 1, 148, 13, 'rgba(10,20,36,0.62)');
      R(VIEW.w / 2 - 74, y - 1, 2, 13, c);
      TXT(k, VIEW.w / 2 - 60, y, 9, c, 'left');
      TXT(label, VIEW.w / 2 - 46, y, 9, '#cfe2ff', 'left');
    });

    if (Math.floor(Game.tick / 26) % 2 === 0) {
      TXT('PRESS  1  /  2  TO  START', VIEW.w / 2, 146, 7, '#8fa8c8', 'center');
    }
  }

  function drawHelp() {
    RA(0, 0, VIEW.w, VIEW.h, '#04070e', 0.92);
    TXT('操  作  说  明', VIEW.w / 2, 9, 11, '#9fe6ff', 'center');
    RA(VIEW.w / 2 - 90, 24, 180, 1, '#2f8fd8', 0.7);

    const rows = [
      ['', 'P1 苍穹', 'P2 赤炎'],
      ['移动', 'A / D', '← / →'],
      ['跳跃', 'W', '↑'],
      ['光刃斩击', 'J', '1'],
      ['能量射击', 'K', '2'],
      ['能量护盾', 'L 按住', '3 按住'],
    ];
    rows.forEach((r, i) => {
      const y = 32 + i * 13;
      const anchor = i === 0 ? '#7d93b8' : '#cfe2ff';
      TXT(r[0], 34, y, 7, '#8fa8c8');
      TXT(r[1], 140, y, 7, i === 0 ? '#4fc3ff' : anchor, 'center');
      TXT(r[2], 236, y, 7, i === 0 ? '#ff7a5c' : anchor, 'center');
    });

    TXT('规则：两胜制，每局 60 秒；血量归零或时间结束血量低者判负。', VIEW.w / 2, 116, 6, '#6f86ad', 'center');
    TXT('护盾可挡下射击、大幅削减斩击伤害，但持续消耗能量，耗尽即破防。', VIEW.w / 2, 127, 6, '#6f86ad', 'center');
    TXT('攻击消耗能量，能量随时间自动回复。', VIEW.w / 2, 138, 6, '#6f86ad', 'center');

    if (Math.floor(Game.tick / 26) % 2 === 0) {
      TXT('按 H / Esc 返回', VIEW.w / 2, 154, 7, '#8fa8c8', 'center');
    }
  }

  /* ======================= 10. LOOP ======================= */
  const STEP_MS = 1000 / 60;
  let acc = 0;
  let last = performance.now();

  function loop(now) {
    requestAnimationFrame(loop);
    let dt = now - last;
    last = now;
    if (dt > 200) dt = 200;
    acc += dt;

    let steps = 0;
    while (acc >= STEP_MS && steps < 5) {
      Game.step();
      acc -= STEP_MS;
      steps++;
    }
    if (steps >= 5) acc = 0;

    Game.render();
    if (steps > 0) Input.endFrame();
  }

  Input.init();
  Game.poseTitle();
  requestAnimationFrame(loop);
})();
