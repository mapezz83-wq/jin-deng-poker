const ICE = { iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }, { urls: "stun:stun.l.google.com:19302" }] };

export function createVoice({ send, toast, getSelfId }) {
  let localStream = null;
  let joined = false;
  let muted = false;
  let speaking = false;
  let audioCtx = null;
  let speakTimer = 0;
  const peers = new Map();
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
    for (const id of [...peers.keys()]) closePeer(id);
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

  function closePeer(id) {
    const peer = peers.get(id);
    if (!peer) return;
    peer.pc.close();
    peer.audio?.remove();
    peers.delete(id);
    remoteSpeaking.delete(id);
  }

  function ensurePeer(id, politeOffer) {
    if (peers.has(id) || !localStream) return peers.get(id);
    const pc = new RTCPeerConnection(ICE);
    const audio = document.createElement("audio");
    audio.autoplay = true;
    audio.playsInline = true;
    audio.setAttribute("playsinline", "");
    document.body.appendChild(audio);
    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
    pc.onicecandidate = (event) => {
      if (event.candidate) send({ type: "voiceSignal", to: id, data: { kind: "ice", candidate: event.candidate } });
    };
    pc.ontrack = (event) => {
      audio.srcObject = event.streams[0];
      audio.play().catch(() => {});
      watchRemote(id, event.streams[0]);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") closePeer(id);
    };
    peers.set(id, { pc, audio });
    if (politeOffer) {
      pc.createOffer()
        .then((offer) => pc.setLocalDescription(offer))
        .then(() => send({ type: "voiceSignal", to: id, data: { kind: "offer", sdp: pc.localDescription } }))
        .catch(() => toast("语音连接没有建立成功"));
    }
    return peers.get(id);
  }

  function watchRemote(id, stream) {
    try {
      audioCtx ||= new AudioContext();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      const timer = setInterval(() => {
        if (!peers.has(id)) {
          clearInterval(timer);
          return;
        }
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const value of data) {
          const n = (value - 128) / 128;
          sum += n * n;
        }
        remoteSpeaking.set(id, Math.sqrt(sum / data.length) > 0.04);
      }, 200);
    } catch { /* 远端音量检测失败不影响收听 */ }
  }

  async function onSignal(from, data) {
    if (!joined || !localStream) return;
    const peer = ensurePeer(from, false);
    const pc = peer.pc;
    try {
      if (data.kind === "offer") {
        await pc.setRemoteDescription(data.sdp);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        send({ type: "voiceSignal", to: from, data: { kind: "answer", sdp: pc.localDescription } });
      } else if (data.kind === "answer") {
        if (pc.signalingState !== "stable") await pc.setRemoteDescription(data.sdp);
      } else if (data.kind === "ice" && data.candidate) {
        await pc.addIceCandidate(data.candidate);
      }
    } catch {
      toast("语音信令处理失败");
    }
  }

  function sync(voice) {
    paint(voice);
    if (!joined) return;
    const selfId = getSelfId();
    const ids = new Set((voice || []).map((item) => item.id));
    for (const id of [...peers.keys()]) {
      if (!ids.has(id)) closePeer(id);
    }
    for (const item of voice || []) {
      if (item.id === selfId || peers.has(item.id)) continue;
      ensurePeer(item.id, selfId < item.id);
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
    sync,
    leave,
    isJoined: () => joined,
    peerStates: () => [...peers.entries()].map(([id, peer]) => ({ id, state: peer.pc.connectionState })),
  };
}
