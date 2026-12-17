/**
 * FallingLight Phone Camera Sender
 *
 * Captures the mobile device's camera (and optional mic) and streams it
 * over WebRTC to the Video Switcher Studio via /ws/switcher?role=camera.
 */
(function () {
  "use strict";

  const RESOLUTIONS = {
    "480p": { width: 854, height: 480 },
    "720p": { width: 1280, height: 720 },
    "1080p": { width: 1920, height: 1080 },
  };

  const RTC_CONFIG = {
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  };

  const STORAGE_KEY_NAME = "fl_phone_cam_name";

  // DOM elements
  const previewVideo = document.getElementById("preview-video");
  const idleOverlay = document.getElementById("idle-overlay");
  const camNameInput = document.getElementById("cam-name");
  const statusPill = document.getElementById("status-pill");
  const statusText = document.getElementById("status-text");
  const errorBanner = document.getElementById("error-banner");
  const btnFlip = document.getElementById("btn-flip");
  const flipLabel = document.getElementById("flip-label");
  const btnAudio = document.getElementById("btn-audio");
  const audioLabel = document.getElementById("audio-label");
  const audioIcon = document.getElementById("audio-icon");
  const resolutionSelect = document.getElementById("resolution-select");
  const btnStream = document.getElementById("btn-stream");
  const streamBtnLabel = document.getElementById("stream-btn-label");
  const metaLine = document.getElementById("meta-line");
  const insecureCard = document.getElementById("insecure-card");
  const currentOriginText = document.getElementById("current-origin-text");
  const btnCopyOrigin = document.getElementById("btn-copy-origin");
  const btnCopyFlag = document.getElementById("btn-copy-flag");

  // State
  let streaming = false;
  let facingMode = "environment"; // "environment" | "user"
  let audioEnabled = false; // Off by default to prevent audio feedback
  let resolutionKey = "720p";

  let localStream = null;
  let ws = null;
  let pc = null;
  let cameraId = null;
  let broadcasterConnected = false;
  let pendingRemoteCandidates = [];
  let reconnectTimer = null;
  let reconnectDelay = 1000;
  let pingTimer = null;
  let wakeLock = null;
  let offerInFlight = false;

  // Restore saved camera name
  try {
    const savedName = localStorage.getItem(STORAGE_KEY_NAME);
    if (savedName && savedName.trim()) {
      camNameInput.value = savedName.trim().slice(0, 48);
    }
  } catch {}

  function getCameraName() {
    const val = (camNameInput.value || "").trim().slice(0, 48);
    return val || "Phone Camera";
  }

  function showError(msg) {
    if (!msg) {
      errorBanner.textContent = "";
      errorBanner.classList.add("hidden");
      return;
    }
    errorBanner.textContent = msg;
    errorBanner.classList.remove("hidden");
  }

  function setStatus(state, label) {
    statusPill.setAttribute("data-state", state);
    statusText.textContent = label;
  }

  function updateAudioUi() {
    btnAudio.setAttribute("aria-pressed", audioEnabled ? "true" : "false");
    audioLabel.textContent = audioEnabled ? "Audio On" : "Audio Off";
    audioIcon.innerHTML = audioEnabled
      ? '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line>'
      : '<line x1="1" y1="1" x2="23" y2="23"></line><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"></path><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line>';
  }

  function updateFlipUi() {
    flipLabel.textContent = facingMode === "user" ? "Front" : "Back";
    previewVideo.classList.toggle("mirrored", facingMode === "user");
  }

  function updateStreamButtonUi() {
    btnStream.classList.toggle("streaming", streaming);
    streamBtnLabel.textContent = streaming ? "Stop Streaming" : "Start Streaming";
    idleOverlay.classList.toggle("hidden", streaming && !!localStream);
  }

  function updateMetaLine() {
    if (!streaming || !localStream) {
      metaLine.textContent = "";
      return;
    }
    const vTrack = localStream.getVideoTracks()[0];
    const settings = vTrack && typeof vTrack.getSettings === "function" ? vTrack.getSettings() : {};
    const dims = settings.width && settings.height ? `${settings.width}×${settings.height}` : resolutionKey;
    const fps = settings.frameRate ? ` ${Math.round(settings.frameRate)}fps` : "";
    const idPart = cameraId ? ` · ${cameraId}` : "";
    metaLine.textContent = `${dims}${fps}${idPart}`;
  }

  function showInsecureCard() {
    if (currentOriginText) {
      currentOriginText.textContent = window.location.origin;
    }
    insecureCard.classList.remove("hidden");
  }

  function isGetUserMediaAvailable() {
    return !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function");
  }

  async function requestWakeLock() {
    try {
      if ("wakeLock" in navigator && navigator.wakeLock) {
        wakeLock = await navigator.wakeLock.request("screen");
      }
    } catch {}
  }

  async function releaseWakeLock() {
    try {
      if (wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch {}
  }

  function buildConstraints() {
    const res = RESOLUTIONS[resolutionKey] || RESOLUTIONS["720p"];
    return {
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: res.width },
        height: { ideal: res.height },
      },
      audio: audioEnabled
        ? {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          }
        : false,
    };
  }

  function stopLocalStream() {
    if (localStream) {
      for (const track of localStream.getTracks()) {
        try { track.stop(); } catch {}
      }
      localStream = null;
    }
    previewVideo.srcObject = null;
  }

  async function acquireMedia() {
    if (!isGetUserMediaAvailable()) {
      showInsecureCard();
      throw new Error("Camera API unavailable (secure context required)");
    }

    const stream = await navigator.mediaDevices.getUserMedia(buildConstraints());
    stopLocalStream();
    localStream = stream;
    previewVideo.srcObject = stream;
    try {
      await previewVideo.play();
    } catch {}
    updateFlipUi();
    updateStreamButtonUi();
    updateMetaLine();
    return stream;
  }

  function wsSend(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  function closePeerConnection() {
    pendingRemoteCandidates = [];
    offerInFlight = false;
    if (pc) {
      try {
        pc.onicecandidate = null;
        pc.onconnectionstatechange = null;
        pc.oniceconnectionstatechange = null;
        pc.close();
      } catch {}
      pc = null;
    }
  }

  async function createAndSendOffer() {
    if (!streaming || !localStream || !ws || ws.readyState !== WebSocket.OPEN) return;
    if (offerInFlight) return;
    offerInFlight = true;

    try {
      closePeerConnection();
      offerInFlight = true;

      const peer = new RTCPeerConnection(RTC_CONFIG);
      pc = peer;

      for (const track of localStream.getTracks()) {
        peer.addTrack(track, localStream);
      }

      peer.onicecandidate = (ev) => {
        if (ev.candidate && pc === peer) {
          wsSend({ type: "cam_ice", candidate: ev.candidate });
        }
      };

      const handleConnState = () => {
        if (pc !== peer) return;
        const connState = peer.connectionState || peer.iceConnectionState;
        if (connState === "connected" || connState === "completed") {
          setStatus("live", "Live to Studio");
        } else if (connState === "connecting" || connState === "checking" || connState === "new") {
          setStatus("waiting", "Waiting for Studio");
        } else if (connState === "disconnected" || connState === "failed" || connState === "closed") {
          if (streaming) {
            setStatus(broadcasterConnected ? "reconnecting" : "waiting", broadcasterConnected ? "Reconnecting" : "Waiting for Studio");
          }
        }
      };

      peer.onconnectionstatechange = handleConnState;
      peer.oniceconnectionstatechange = handleConnState;

      const offer = await peer.createOffer();
      if (pc !== peer) return;
      await peer.setLocalDescription(offer);

      wsSend({
        type: "cam_offer",
        sdp: peer.localDescription,
      });
    } catch (err) {
      showError(`WebRTC offer failed: ${err && err.message ? err.message : String(err)}`);
    } finally {
      offerInFlight = false;
    }
  }

  async function handleRemoteAnswer(sdp) {
    if (!pc || !sdp) return;
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      const queued = pendingRemoteCandidates.splice(0);
      for (const c of queued) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(c));
        } catch {}
      }
    } catch (err) {
      showError(`Failed to apply studio answer: ${err && err.message ? err.message : String(err)}`);
    }
  }

  async function handleRemoteIce(candidate) {
    if (!pc || !candidate) return;
    if (!pc.remoteDescription) {
      pendingRemoteCandidates.push(candidate);
      return;
    }
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {}
  }

  function clearTimers() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  }

  function closeWebSocket() {
    clearTimers();
    if (ws) {
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
      } catch {}
      ws = null;
    }
  }

  function scheduleReconnect() {
    if (!streaming) return;
    clearTimers();
    setStatus("reconnecting", "Reconnecting");
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (streaming) connectWebSocket();
    }, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 1.6, 5000);
  }

  function connectWebSocket() {
    closeWebSocket();
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const nameParam = encodeURIComponent(getCameraName());
    const url = `${proto}//${window.location.host}/ws/switcher?role=camera&name=${nameParam}`;

    const socket = new WebSocket(url);
    ws = socket;

    socket.onopen = () => {
      if (ws !== socket) return;
      reconnectDelay = 1000;
      showError("");
      pingTimer = setInterval(() => {
        wsSend({ type: "ping" });
      }, 20000);
    };

    socket.onmessage = (ev) => {
      if (ws !== socket) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== "string") return;

      switch (msg.type) {
        case "connected":
          cameraId = msg.cameraId || null;
          broadcasterConnected = !!msg.broadcasterConnected;
          updateMetaLine();
          setStatus("waiting", "Waiting for Studio");
          if (broadcasterConnected) {
            createAndSendOffer();
          }
          break;

        case "broadcaster_ready":
          broadcasterConnected = true;
          setStatus("waiting", "Waiting for Studio");
          createAndSendOffer();
          break;

        case "broadcaster_left":
          broadcasterConnected = false;
          closePeerConnection();
          if (streaming) {
            setStatus("waiting", "Waiting for Studio");
          }
          break;

        case "cam_request_offer":
          broadcasterConnected = true;
          createAndSendOffer();
          break;

        case "cam_answer":
          handleRemoteAnswer(msg.sdp);
          break;

        case "cam_ice":
          handleRemoteIce(msg.candidate);
          break;

        case "error":
          showError(msg.message || "Signaling error");
          break;
      }
    };

    socket.onerror = () => {
      // onclose handles reconnect
    };

    socket.onclose = () => {
      if (ws !== socket) return;
      ws = null;
      clearTimers();
      closePeerConnection();
      if (streaming) {
        scheduleReconnect();
      }
    };
  }

  async function startStreaming() {
    showError("");
    if (!isGetUserMediaAvailable()) {
      showInsecureCard();
      return;
    }

    try {
      streaming = true;
      updateStreamButtonUi();
      setStatus("waiting", "Waiting for Studio");
      await acquireMedia();
      await requestWakeLock();
      connectWebSocket();
    } catch (err) {
      streaming = false;
      stopLocalStream();
      closePeerConnection();
      closeWebSocket();
      await releaseWakeLock();
      updateStreamButtonUi();
      setStatus("idle", "Ready");
      if (err && err.name === "SecurityError") {
        showInsecureCard();
      } else {
        showError(`Camera error: ${err && err.message ? err.message : String(err)}`);
      }
    }
  }

  async function stopStreaming() {
    streaming = false;
    broadcasterConnected = false;
    cameraId = null;
    closePeerConnection();
    closeWebSocket();
    stopLocalStream();
    await releaseWakeLock();
    showError("");
    updateStreamButtonUi();
    updateMetaLine();
    setStatus("idle", "Ready");
  }

  async function restartMediaAndRenegotiate(forceRenegotiate) {
    if (!streaming) return;
    try {
      showError("");
      const prevStream = localStream;
      if (prevStream) {
        for (const t of prevStream.getTracks()) {
          try { t.stop(); } catch {}
        }
        localStream = null;
        previewVideo.srcObject = null;
      }
      const newStream = await navigator.mediaDevices.getUserMedia(buildConstraints());
      localStream = newStream;
      previewVideo.srcObject = newStream;
      try { await previewVideo.play(); } catch {}
      updateFlipUi();
      updateMetaLine();

      if (pc && !forceRenegotiate) {
        const senders = pc.getSenders();
        const newVideoTrack = newStream.getVideoTracks()[0];
        const newAudioTrack = newStream.getAudioTracks()[0];
        const videoSender = senders.find((s) => s.track && s.track.kind === "video");
        const audioSender = senders.find((s) => s.track && s.track.kind === "audio");
        const audioOk = audioEnabled ? Boolean(audioSender && newAudioTrack) : !audioSender;
        if (videoSender && newVideoTrack && audioOk) {
          await videoSender.replaceTrack(newVideoTrack);
          if (audioEnabled && audioSender && newAudioTrack) {
            await audioSender.replaceTrack(newAudioTrack);
          }
          return;
        }
      }

      if (broadcasterConnected && ws && ws.readyState === WebSocket.OPEN) {
        await createAndSendOffer();
      }
    } catch (err) {
      showError(`Failed to update camera settings: ${err && err.message ? err.message : String(err)}`);
    }
  }

  // Event listeners
  btnStream.addEventListener("click", () => {
    if (streaming) {
      stopStreaming();
    } else {
      startStreaming();
    }
  });

  btnFlip.addEventListener("click", () => {
    facingMode = facingMode === "environment" ? "user" : "environment";
    updateFlipUi();
    if (streaming) {
      restartMediaAndRenegotiate(false);
    }
  });

  btnAudio.addEventListener("click", () => {
    audioEnabled = !audioEnabled;
    updateAudioUi();
    if (streaming) {
      // Adding/removing audio transceiver requires fresh offer
      restartMediaAndRenegotiate(true);
    }
  });

  resolutionSelect.addEventListener("change", () => {
    resolutionKey = resolutionSelect.value;
    if (streaming) {
      restartMediaAndRenegotiate(false);
    }
  });

  camNameInput.addEventListener("change", () => {
    const clean = getCameraName();
    camNameInput.value = clean;
    try {
      localStorage.setItem(STORAGE_KEY_NAME, clean);
    } catch {}
    if (streaming) {
      closePeerConnection();
      connectWebSocket();
    }
  });

  async function copyText(text, btn, defaultLabel) {
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = "Copied!";
      setTimeout(() => { btn.textContent = defaultLabel; }, 1600);
    } catch {
      btn.textContent = "Copy manually";
      setTimeout(() => { btn.textContent = defaultLabel; }, 1600);
    }
  }

  if (btnCopyOrigin) {
    btnCopyOrigin.addEventListener("click", () => {
      copyText(window.location.origin, btnCopyOrigin, "Copy Server Origin");
    });
  }

  if (btnCopyFlag) {
    btnCopyFlag.addEventListener("click", () => {
      copyText(
        "chrome://flags/#unsafely-treat-insecure-origin-as-secure",
        btnCopyFlag,
        "Copy Chrome Flag"
      );
    });
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && streaming) {
      requestWakeLock();
    }
  });

  window.addEventListener("beforeunload", () => {
    closePeerConnection();
    closeWebSocket();
    stopLocalStream();
  });

  // Initial UI setup
  updateAudioUi();
  updateFlipUi();
  updateStreamButtonUi();
  setStatus("idle", "Ready");

  if (!isGetUserMediaAvailable()) {
    showInsecureCard();
  }
})();
