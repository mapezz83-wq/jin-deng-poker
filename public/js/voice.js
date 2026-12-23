const ICE = { iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }, { urls: "stun:stun.l.google.com:19302" }] };

export function createVoice({ send, toast, getSelfId }) {
  let localStream = null;
  let joined = false;
  let muted = false;
  let speaking = false;
  let audioCtx = null;
  let speakTimer = 0;
  const remoteSpeaking = new Map();

  function statusText(voice) {
    if (!joined) return voice?.length ? `语音中 ${voice.length} 人，点加入语音` : "语音未加入";
    const names = (voice || []).map((item) => item.name + (item.muted ? "（闭麦）" : item.speaking ? "（说话）" : ""));
    return names.length ? `语音：${names.join("、")}` : "已加入语音";
  }

  function paint(voice) {
    const inVoice = new Map((voice || []).map((item) => [item.id, item]));
    for (const prefix of ["lobby", "table"]) {
      const join = document.getElementById(`${prefix}-voice-join`);
      const mute = document.getElementById(`${prefix}-voice-mute`);
      const leave = document.getElementById(`${prefix}-voice-leave`);
      const status = document.getElementById(`${prefix}-voice-status`);
      if (!join) continue;
      join.hidden = joined;
      mute.hidden = !joined;
      leave.hidden = !joined;
      mute.textContent = muted ? "开麦" : "闭麦";
      status.textContent = statusText(voice);
    }
    document.querySelectorAll(".seat").forEach((seat) => {
      const id = seat.dataset.player;
      const info = inVoice.get(id);
      seat.classList.toggle("speaking", Boolean(info && (info.speaking || remoteSpeaking.get(id))));
      let badge = seat.querySelector(".mic-badge");
      if (!info) {
        badge?.remove();
        return;
      }
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "mic-badge";
        seat.querySelector(".avatar-wrap")?.appendChild(badge);
      }
      badge.textContent = info.muted ? "闭" : "麦";
      badge.classList.toggle("muted", info.muted);
    });
    const hero = document.getElementById("hero-avatar");
    const self = inVoice.get(getSelfId());
    hero?.classList.toggle("speaking", Boolean(self && (self.speaking || speaking)));
  }

  async function join() {
    if (joined) return;
    if (!window.isSecureContext) {
      toast("语音需要用 HTTPS 打开，手机浏览器才能使用麦克风");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      toast("这个浏览器不能使用麦克风");
      return;
    }
    try {
      audioCtx ||= new AudioContext();
      if (audioCtx.state === "suspended") await audioCtx.resume();
    } catch {
      /* 播放通道稍后仍会再试 */
    }
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (error) {
      const name = error && error.name;
      if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
        toast("没有麦克风权限，无法加入语音");
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        toast("没有找到麦克风，无法加入语音");
      } else {
        toast("打不开麦克风，请检查设备后再试");
      }
      return;
    }
    joined = true;
    muted = false;
    send({ type: "voiceJoin" });
    startMeter();
    startCapture();
    paint([]);
  }

  function setMuted(next) {
    if (!joined || !localStream) return;
    muted = next;
    localStream.getAudioTracks().forEach((track) => { track.enabled = !muted; });
    if (muted && speaking) {
      speaking = false;
      send({ type: "voiceSpeaking", speaking: false });
    }
    send({ type: "voiceMute", muted });
  }

  function leave() {
    if (!joined && !localStream) return;
    joined = false;
    muted = false;
    speaking = false;
    clearInterval(speakTimer);
    speakTimer = 0;
    stopCapture();
    playheads.clear();
    localStream?.getTracks().forEach((track) => track.stop());
    localStream = null;
    remoteSpeaking.clear();
    send({ type: "voiceLeave" });
    paint([]);
  }

  function startMeter() {
    try {
      audioCtx ||= new AudioContext();
      const source = audioCtx.createMediaStreamSource(localStream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      speakTimer = setInterval(() => {
        if (!joined || muted) return;
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const value of data) {
          const n = (value - 128) / 128;
          sum += n * n;
        }
        const level = Math.sqrt(sum / data.length);
        const next = level > 0.045;
        if (next !== speaking) {
          speaking = next;
          send({ type: "voiceSpeaking", speaking });
        }
      }, 180);
    } catch {
      /* 说话指示失败时仍可通话 */
    }
  }

  let captureNode = null;
  let captureSource = null;
  let captureSink = null;
  const playheads = new Map();
  const voiceIds = new Set();

  function stopCapture() {
    try { captureNode?.disconnect(); } catch {}
    try { captureSource?.disconnect(); } catch {}
    try { captureSink?.disconnect(); } catch {}
    if (captureNode) captureNode.onaudioprocess = null;
    captureNode = null;
    captureSource = null;
    captureSink = null;
  }

  function downsample(input, fromRate, toRate) {
    if (!fromRate || fromRate === toRate) return input;
    const ratio = fromRate / toRate;
    const length = Math.max(1, Math.floor(input.length / ratio));
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) sum += input[j];
      out[i] = sum / (end - start);
    }
    return out;
  }

  function encodePcm(floats) {
    const bytes = new Uint8Array(floats.length * 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < floats.length; i++) {
      const s = Math.max(-1, Math.min(1, floats[i]));
      view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    let bin = "";
    for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function decodePcm(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const view = new DataView(bytes.buffer);
    const out = new Float32Array(Math.floor(bytes.length / 2));
    for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 0x8000;
    return out;
  }

  function startCapture() {
    stopCapture();
    try {
      audioCtx ||= new AudioContext();
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      captureSource = audioCtx.createMediaStreamSource(localStream);
      captureNode = audioCtx.createScriptProcessor(2048, 1, 1);
      captureSink = audioCtx.createGain();
      captureSink.gain.value = 0;
      captureNode.onaudioprocess = (event) => {
        if (!joined || muted || !localStream) return;
        const input = event.inputBuffer.getChannelData(0);
        const pcm = downsample(input, audioCtx.sampleRate, 16000);
        send({ type: "voiceAudio", rate: 16000, data: encodePcm(pcm) });
      };
      captureSource.connect(captureNode);
      captureNode.connect(captureSink);
      captureSink.connect(audioCtx.destination);
    } catch {
      toast("语音发送没有启动成功");
    }
  }

  function playRemote(from, data, rate) {
    if (!joined || from === getSelfId() || typeof data !== "string") return;
    try {
      audioCtx ||= new AudioContext();
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      const pcm = decodePcm(data);
      if (!pcm.length) return;
      const sampleRate = Number(rate) || 16000;
      const buffer = audioCtx.createBuffer(1, pcm.length, sampleRate);
      buffer.copyToChannel(pcm, 0);
      const src = audioCtx.createBufferSource();
      src.buffer = buffer;
      src.connect(audioCtx.destination);
      const now = audioCtx.currentTime;
      let at = playheads.get(from) || 0;
      if (at < now + 0.04 || at > now + 0.6) at = now + 0.08;
      src.start(at);
      playheads.set(from, at + buffer.duration);
      let sum = 0;
      for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
      remoteSpeaking.set(from, Math.sqrt(sum / pcm.length) > 0.04);
    } catch {
      /* 单段声音失败不影响后面的声音 */
    }
  }

  async function onSignal() {}

  function onAudio(from, data, rate) {
    if (!voiceIds.size || voiceIds.has(from)) playRemote(from, data, rate);
  }

  function sync(voice) {
    paint(voice);
    voiceIds.clear();
    for (const item of voice || []) voiceIds.add(item.id);
    if (!joined) return;
    for (const id of [...playheads.keys()]) {
      if (!voiceIds.has(id)) {
        playheads.delete(id);
        remoteSpeaking.delete(id);
      }
    }
  }

  function bind(prefix) {
    document.getElementById(`${prefix}-voice-join`)?.addEventListener("click", () => join());
    document.getElementById(`${prefix}-voice-mute`)?.addEventListener("click", () => setMuted(!muted));
    document.getElementById(`${prefix}-voice-leave`)?.addEventListener("click", () => leave());
  }
  bind("lobby");
  bind("table");

  return {
    onSignal,
    onAudio,
    sync,
    leave,
    isJoined: () => joined,
    peerStates: () => [],
  };
}
