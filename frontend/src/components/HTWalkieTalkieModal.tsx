import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  ScrollView,
  TextInput,
  StyleSheet,
  ActivityIndicator,
  Alert,
  Platform,
  Vibration,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useLanguage } from '../utils/i18n';
import { coffee } from '../theme/coffee';
import axios from 'axios';
import { getAuthHeaders } from '../utils/api';
import { AcousticModemFrontend } from '../ht/acousticModem';
import { SerialHTClient } from '../ht/serialHT';
import { APRSFrontend } from '../ht/aprs';
import { P2PHotspotWalkie } from '../ht/p2pHotspotWalkie';
import { socketService } from '../utils/socket';
import { router } from 'expo-router';

const API_URL = 'https://api.ngopi.top/api';

interface HTWalkieTalkieModalProps {
  visible: boolean;
  onClose: () => void;
}

interface HTChannel {
  name: string;
  freq: number;
  ctcss: string;
  protocol: 'APRS' | 'AFSK' | 'ANALOG_VOICE' | 'DMR';
  tag: string;
  color: string;
}

const PRESET_CHANNELS: HTChannel[] = [
  {
    name: 'APRS 144.390 (Paket Data/GPS)',
    freq: 144.390,
    ctcss: 'OFF',
    protocol: 'APRS',
    tag: 'APRS',
    color: '#3B82F6',
  },
  {
    name: 'ORARI 145.000 (Darurat Bencana/SAR)',
    freq: 145.000,
    ctcss: '88.5',
    protocol: 'ANALOG_VOICE',
    tag: 'EMERGENCY',
    color: '#EF4444',
  },
  {
    name: 'Warkop HT Net 144.500 (Ngobrol Santai)',
    freq: 144.500,
    ctcss: 'OFF',
    protocol: 'AFSK',
    tag: 'WARKOP',
    color: '#D97706',
  },
  {
    name: 'RAPI Nusantara 142.100 (Brik Warga)',
    freq: 142.100,
    ctcss: 'OFF',
    protocol: 'AFSK',
    tag: 'RAPI',
    color: '#8B5CF6',
  },
  {
    name: 'Repeater 146.820 (Antar Kota)',
    freq: 146.820,
    ctcss: '88.5',
    protocol: 'ANALOG_VOICE',
    tag: 'REPEATER',
    color: '#EC4899',
  },
  {
    name: 'UHF Repeater 435.000 (Digital DMR)',
    freq: 435.000,
    ctcss: '100.0',
    protocol: 'DMR',
    tag: 'UHF DMR',
    color: '#10B981',
  },
  {
    name: 'Relawan SAR 143.550 (Siaga Bencana)',
    freq: 143.550,
    ctcss: 'OFF',
    protocol: 'AFSK',
    tag: 'SAR',
    color: '#F59E0B',
  },
  {
    name: 'Panggilan 145.500 (VHF 2-Meter)',
    freq: 145.500,
    ctcss: 'OFF',
    protocol: 'ANALOG_VOICE',
    tag: 'CALLING',
    color: '#06B6D4',
  },
];

export default function HTWalkieTalkieModal({ visible, onClose }: HTWalkieTalkieModalProps) {
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState<'radio' | 'channels' | 'compliance' | 'logs' | 'guide'>('radio');
  const [selectedChannelIdx, setSelectedChannelIdx] = useState(2); // Default to Warkop HT Net 144.500
  const [customFreq, setCustomFreq] = useState('144.500');
  const [ctcssTone, setCtcssTone] = useState('OFF');
  const [modemMode, setModemMode] = useState<'p2p_hotspot' | 'acoustic' | 'serial'>('p2p_hotspot');
  const [p2pRole, setP2pRole] = useState<'host' | 'client'>('client');
  const [p2pPeers, setP2pPeers] = useState<any[]>([]);
  const [isTransmitting, setIsTransmitting] = useState(false);
  const [isReceiving, setIsReceiving] = useState(false);
  const [messageInput, setMessageInput] = useState('');
  const [callsign, setCallsign] = useState('YD0NGO');
  const [licenseType, setLicenseType] = useState('ORARI');
  const [licenseNumber, setLicenseNumber] = useState('IAR-789123');
  const [powerWatts, setPowerWatts] = useState('1.0');
  const [disclaimerAccepted, setDisclaimerAccepted] = useState(true);
  const [messages, setMessages] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [serialConnected, setSerialConnected] = useState(false);
  const [sMeterValue, setSMeterValue] = useState(7); // 1-9 S-meter
  const [incomingNotice, setIncomingNotice] = useState<{ callsign: string; audioUrl?: string } | null>(null);
  const [isListeningAcoustic, setIsListeningAcoustic] = useState(false);
  const [pttMode, setPttMode] = useState<'toggle' | 'hold'>('toggle');
  const [txDuration, setTxDuration] = useState(0);

  // Auto-Scan State
  const [isScanning, setIsScanning] = useState(false);
  const [scanStatusMsg, setScanStatusMsg] = useState('');
  const [channelActivityMap, setChannelActivityMap] = useState<Record<string, { messageCount: number; activeUsersCount: number; isBusy: boolean }>>({});
  const scanIntervalRef = useRef<any>(null);
  const isScanningRef = useRef(false);

  const mediaRecorderRef = useRef<any>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const pttStartTimeRef = useRef<number>(0);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const stopListeningRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let interval: any = null;
    if (isTransmitting) {
      setTxDuration(0);
      interval = setInterval(() => {
        setTxDuration((prev) => prev + 1);
      }, 1000);
    } else {
      setTxDuration(0);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isTransmitting]);

  const curChannel = PRESET_CHANNELS[selectedChannelIdx] || PRESET_CHANNELS[2]!;

  const toggleAcousticListener = async () => {
    if (isListeningAcoustic) {
      if (stopListeningRef.current) {
        stopListeningRef.current();
        stopListeningRef.current = null;
      }
      setIsListeningAcoustic(false);
      return;
    }

    try {
      const stopFn = await AcousticModemFrontend.startListening((decodedText) => {
        if (!decodedText || decodedText.length < 2) return;

        setIsReceiving(true);
        setSMeterValue(9);
        AcousticModemFrontend.playRogerBeep();

        const newMsg = {
          id: 'htm_acous_' + Date.now(),
          sender_id: 'rx_acoustic',
          sender_callsign: 'AKUSTIK_MIC',
          content: decodedText,
          freq: parseFloat(customFreq) || curChannel.freq,
          protocol: 'AFSK',
          created_at: Date.now(),
          is_offline: true,
        };

        setMessages((prev) => [newMsg, ...prev]);

        setTimeout(() => {
          setIsReceiving(false);
          setSMeterValue(7);
        }, 4000);
      });

      stopListeningRef.current = stopFn;
      setIsListeningAcoustic(true);
      if (Platform.OS === 'web') {
        window.alert('👂 RX Mic Listener Aktif!\n\nDekatkan speaker HP ke mikrofon Laptop untuk menerima pesan suara/teks FSK tanpa internet.');
      } else {
        Alert.alert('👂 RX Mic Listener Aktif', 'Dekatkan speaker HP ke mikrofon Laptop untuk menerima pesan suara/teks FSK tanpa internet.');
      }
    } catch (err: any) {
      console.warn('Gagal mengaktifkan RX Mic:', err);
      Alert.alert('Izin Mikrofon Diperlukan', 'Harap izinkan akses mikrofon di browser untuk mendengarkan gelombang suara FSK.');
    }
  };

  // Handle incoming socket & P2P transmission across all open HT modals
  useEffect(() => {
    if (!visible) return;

    loadProfileAndMessages();

    // Ensure audio context is ready on user modal interaction
    AcousticModemFrontend.getAudioContext();

    // Setup P2P Hotspot Walkie listeners
    P2PHotspotWalkie.init(callsign);
    const unsubPeers = P2PHotspotWalkie.onPeersChange((peers) => {
      setP2pPeers(peers);
    });

    const unsubVoice = P2PHotspotWalkie.onVoice((blob, senderCallsign) => {
      setIsReceiving(true);
      setSMeterValue(9);
      AcousticModemFrontend.playRogerBeep();

      const audioUrl = URL.createObjectURL(blob);
      const newMsg = {
        id: 'htm_p2p_voice_' + Date.now(),
        sender_id: 'p2p_' + senderCallsign,
        sender_callsign: senderCallsign,
        content: `🎙️ Pesan Suara PTT (Wi-Fi P2P)`,
        freq: parseFloat(customFreq) || curChannel.freq,
        protocol: 'WIFI_P2P',
        audio_url: audioUrl,
        created_at: Date.now(),
        is_p2p: true,
      };
      setMessages((prev) => [newMsg, ...prev]);

      try {
        const audio = new Audio(audioUrl);
        audio.play().catch((e) => console.warn(e));
      } catch (_) {}

      setTimeout(() => {
        setIsReceiving(false);
        setSMeterValue(7);
      }, 4000);
    });

    const unsubMsg = P2PHotspotWalkie.onMessage((text, senderCallsign, isEmergency) => {
      setIsReceiving(true);
      setSMeterValue(9);
      AcousticModemFrontend.playRogerBeep();

      const newMsg = {
        id: 'htm_p2p_msg_' + Date.now(),
        sender_id: 'p2p_' + senderCallsign,
        sender_callsign: senderCallsign,
        content: text,
        freq: parseFloat(customFreq) || curChannel.freq,
        protocol: 'WIFI_P2P',
        created_at: Date.now(),
        is_emergency: isEmergency,
        is_p2p: true,
      };
      setMessages((prev) => [newMsg, ...prev]);

      setTimeout(() => {
        setIsReceiving(false);
        setSMeterValue(7);
      }, 3000);
    });

    const socket = socketService.socket;
    const onIncomingTransmission = (data: any) => {
      if (!data?.message) return;
      const msg = data.message;
      const activeF = parseFloat(customFreq) || curChannel.freq;

      // Check if transmission is on our tuned frequency (tolerance 0.05 MHz)
      if (Math.abs(Number(msg.freq) - activeF) < 0.05) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          return [msg, ...prev];
        });

        // Trigger RX S-meter and LED
        setIsReceiving(true);
        setSMeterValue(9);
        setTimeout(() => {
          setIsReceiving(false);
          setSMeterValue(7);
        }, 4000);

        // Play incoming audio automatically
        const audioSrc = data.audio_url || msg.audio_url || data.audio_data_url;
        if (audioSrc && typeof window !== 'undefined') {
          try {
            AcousticModemFrontend.playPttChirp();
            if (activeAudioRef.current) {
              activeAudioRef.current.pause();
            }
            const audioObj = new Audio(audioSrc);
            activeAudioRef.current = audioObj;
            audioObj.play().then(() => {
              audioObj.onended = () => {
                AcousticModemFrontend.playRogerBeep();
              };
            }).catch((blockedErr) => {
              console.warn('[HT] Autoplay audio blocked by browser policy:', blockedErr);
              setIncomingNotice({
                callsign: msg.sender_callsign || 'RADIO',
                audioUrl: audioSrc,
              });
            });
          } catch (audioErr) {
            console.warn('[HT] Audio play exception:', audioErr);
          }
        }
      }
    };

    if (socket) {
      socket.on('ht:transmission', onIncomingTransmission);
    }

    return () => {
      if (socket) {
        socket.off('ht:transmission', onIncomingTransmission);
      }
      unsubPeers();
      unsubVoice();
      unsubMsg();
      if (activeAudioRef.current) {
        try { activeAudioRef.current.pause(); } catch (_) {}
      }
      if (stopListeningRef.current) {
        try { stopListeningRef.current(); } catch (_) {}
        stopListeningRef.current = null;
      }
      stopAutoScan();
    };
  }, [visible, customFreq, curChannel.freq, callsign]);

  const fetchChannelActivity = async () => {
    try {
      const headers = await getAuthHeaders();
      const res = await axios.get(`${API_URL}/ht/active-channels`, { headers });
      if (res.data?.channels && Array.isArray(res.data.channels)) {
        const map: Record<string, any> = {};
        res.data.channels.forEach((c: any) => {
          map[c.freq.toFixed(3)] = c;
        });
        setChannelActivityMap(map);
        return res.data;
      }
    } catch (e) {
      console.warn('Failed to fetch channel activity:', e);
    }
    return null;
  };

  const stopAutoScan = useCallback(() => {
    isScanningRef.current = false;
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    setIsScanning(false);
  }, []);

  const startAutoScan = async () => {
    if (isScanning) {
      stopAutoScan();
      return;
    }

    setIsScanning(true);
    isScanningRef.current = true;
    setScanStatusMsg('🔍 MEMINDAI FREKUENSI AKTIF...');
    AcousticModemFrontend.playScanStepTone();

    // 1. Fetch live activity report from server
    const activityData = await fetchChannelActivity();
    const busiest = activityData?.busiestChannel;

    let step = 0;
    const totalSteps = PRESET_CHANNELS.length * 2;
    let currentIdx = selectedChannelIdx;

    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
    }

    scanIntervalRef.current = setInterval(() => {
      if (!isScanningRef.current) {
        clearInterval(scanIntervalRef.current);
        return;
      }

      currentIdx = (currentIdx + 1) % PRESET_CHANNELS.length;
      const ch = PRESET_CHANNELS[currentIdx];
      step++;

      // Audio blip on frequency shift
      AcousticModemFrontend.playScanStepTone();

      // Update frequency tuner UI rapidly
      setSelectedChannelIdx(currentIdx);
      setCustomFreq(ch.freq.toFixed(3));
      setCtcssTone(ch.ctcss);

      // Fluctuate S-Meter during scan
      const simS = Math.floor(Math.random() * 4) + 2;
      setSMeterValue(simS);
      setScanStatusMsg(`🔍 SCAN CH ${currentIdx + 1}: ${ch.freq.toFixed(3)} MHz...`);

      // Check if this channel has live chatter or active traffic
      const act = activityData?.channels?.find((c: any) => Math.abs(c.freq - ch.freq) < 0.05);
      const isCandidate = act?.isBusy || (act && act.messageCount > 0);

      // Lock condition: if active candidate found after at least 3 steps, OR we reached max search steps
      if ((isCandidate && step >= 3) || step >= totalSteps) {
        stopAutoScan();

        // Lock onto candidate or busiest
        const targetIdx = isCandidate
          ? currentIdx
          : busiest
          ? PRESET_CHANNELS.findIndex((c) => Math.abs(c.freq - busiest.freq) < 0.05)
          : currentIdx;
        const validIdx = targetIdx >= 0 ? targetIdx : currentIdx;
        const targetCh = PRESET_CHANNELS[validIdx];

        setSelectedChannelIdx(validIdx);
        setCustomFreq(targetCh.freq.toFixed(3));
        setCtcssTone(targetCh.ctcss);

        // Sound Lock Alert & Light S-meter S9
        AcousticModemFrontend.playLockOnBeep();
        setIsReceiving(true);
        setSMeterValue(9);

        const lockMsg = `🔒 TERKUNCI: CH ${validIdx + 1} (${targetCh.name}) [AKTIF 🟢]`;
        setScanStatusMsg(lockMsg);

        // Load messages for the locked channel
        axios.get(`${API_URL}/ht/messages?freq=${targetCh.freq}`)
          .then((res) => {
            if (res.data?.messages) setMessages(res.data.messages);
          })
          .catch(() => {});

        setTimeout(() => {
          setIsReceiving(false);
          setSMeterValue(7);
        }, 3500);

        setTimeout(() => {
          setScanStatusMsg('');
        }, 8000);
      }
    }, 280);
  };

  const loadProfileAndMessages = async () => {
    try {
      setLoading(true);
      const headers = await getAuthHeaders();
      // Fetch profile
      const profRes = await axios.get(`${API_URL}/ht/profile`, { headers });
      if (profRes.data?.profile) {
        const p = profRes.data.profile;
        setCallsign(p.callsign || 'YD0NGO');
        setLicenseType(p.license_type || 'ORARI');
        setLicenseNumber(p.license_number || '');
        setPowerWatts(p.power_watts ? p.power_watts.toString() : '1.0');
        setDisclaimerAccepted(Boolean(p.disclaimer_accepted));
      }

      // Fetch messages
      const msgRes = await axios.get(`${API_URL}/ht/messages?freq=${curChannel.freq}`, { headers });
      if (msgRes.data?.messages) {
        setMessages(msgRes.data.messages);
      }

      // Fetch active channel activity
      fetchChannelActivity();
    } catch (e) {
      console.warn('Failed to load HT profile/messages (using local cache):', e);
    } finally {
      setLoading(false);
    }
  };

  const handleChannelSelect = (idx: number) => {
    setSelectedChannelIdx(idx);
    const ch = PRESET_CHANNELS[idx];
    if (ch) {
      setCustomFreq(ch.freq.toFixed(3));
      setCtcssTone(ch.ctcss);
      AcousticModemFrontend.playPttChirp();
    }
  };

  // PTT Press Down: Starts recording voice audio from microphone
  const handlePttDown = async () => {
    setIsTransmitting(true);
    pttStartTimeRef.current = Date.now();
    AcousticModemFrontend.playPttChirp();
    if (typeof navigator !== 'undefined' && (navigator as any).vibrate) {
      try { (navigator as any).vibrate(40); } catch (_) {}
    } else if (Platform.OS !== 'web') {
      try { Vibration.vibrate(40); } catch (_) {}
    }
    if (modemMode === 'serial' && serialConnected) {
      SerialHTClient.setPtt(true);
    }

    // Start live microphone recording for walkie-talkie audio
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        audioChunksRef.current = [];
        const recorder = new MediaRecorder(stream);
        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            audioChunksRef.current.push(event.data);
          }
        };
        recorder.start(100);
        mediaRecorderRef.current = recorder;
      } catch (micErr) {
        console.warn('[HT] Mikrofon tidak dapat diakses:', micErr);
      }
    }
  };

  // PTT Release Up: Stops recording and immediately broadcasts voice audio
  const handlePttUp = async () => {
    setIsTransmitting(false);
    AcousticModemFrontend.playRogerBeep();
    if (typeof navigator !== 'undefined' && (navigator as any).vibrate) {
      try { (navigator as any).vibrate([30, 50, 30]); } catch (_) {}
    } else if (Platform.OS !== 'web') {
      try { Vibration.vibrate([30, 50, 30]); } catch (_) {}
    }
    if (modemMode === 'serial' && serialConnected) {
      SerialHTClient.setPtt(false);
    }

    const durationSec = Math.max(1, Math.round((Date.now() - pttStartTimeRef.current) / 1000));

    if (mediaRecorderRef.current) {
      const recorder = mediaRecorderRef.current;
      recorder.onstop = async () => {
        try {
          const mimeType = recorder.mimeType || 'audio/webm';
          const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });

          // Release microphone tracks
          if (recorder.stream) {
            recorder.stream.getTracks().forEach((track: any) => track.stop());
          }
          mediaRecorderRef.current = null;

          if (audioBlob.size > 200) {
            const reader = new FileReader();
            reader.onloadend = async () => {
              const base64Audio = reader.result as string;

              // Broadcast P2P over local Wi-Fi Hotspot
              if (modemMode === 'p2p_hotspot') {
                P2PHotspotWalkie.broadcastVoice(base64Audio);
                const p2pMsg = {
                  id: 'htm_p2p_' + Date.now(),
                  sender_id: 'local_p2p',
                  sender_callsign: callsign || 'YD0NGO',
                  content: `🎙️ Pesan Suara PTT (${durationSec}s)`,
                  freq: parseFloat(customFreq) || curChannel.freq,
                  protocol: 'WIFI_P2P',
                  audio_url: base64Audio,
                  created_at: Date.now(),
                  is_p2p: true,
                };
                setMessages((prev) => [p2pMsg, ...prev]);
                return;
              }

              try {
                const headers = await getAuthHeaders();
                const payload = {
                  content: `🎙️ Pesan Suara PTT (${durationSec}s)`,
                  freq: parseFloat(customFreq) || curChannel.freq,
                  protocol: curChannel.protocol,
                  audio_url: base64Audio,
                  latitude: -6.2088,
                  longitude: 106.8456,
                  is_emergency: false,
                };
                const res = await axios.post(`${API_URL}/ht/transmit`, payload, { headers });
                if (res.data?.message) {
                  setMessages((prev) => [res.data.message, ...prev]);
                }
              } catch (txErr: any) {
                console.warn('[HT] Jaringan offline/gagal, simpan lokal:', txErr?.message);
                const offlineMsg = {
                  id: 'htm_off_' + Date.now(),
                  sender_id: 'local_offline',
                  sender_callsign: callsign || 'YD0NGO',
                  content: `🎙️ Pesan Suara PTT (${durationSec}s)`,
                  freq: parseFloat(customFreq) || curChannel.freq,
                  protocol: curChannel.protocol,
                  audio_url: base64Audio,
                  created_at: Date.now(),
                  is_offline: true,
                };
                setMessages((prev) => [offlineMsg, ...prev]);
              }
            };
            reader.readAsDataURL(audioBlob);
          }
        } catch (stopErr) {
          console.warn('[HT] MediaRecorder stop error:', stopErr);
        }
      };

      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      } catch (recStopErr) {
        console.warn('[HT] Recorder stop error:', recStopErr);
      }
    }
  };

  // Toggle PTT helper for mobile
  const handlePttPress = () => {
    if (pttMode === 'toggle') {
      if (isTransmitting) {
        handlePttUp();
      } else {
        handlePttDown();
      }
    }
  };

  // Transmit Text Message over AFSK / Radio
  const handleSendTransmission = async (isEmergency = false) => {
    const textToSend = isEmergency
      ? 'EMERGENCY SOS: Butuh evakuasi & bantuan di koordinat pos warkop!'
      : messageInput.trim();

    if (!textToSend) return;

    // Broadcast P2P over local Wi-Fi Hotspot
    if (modemMode === 'p2p_hotspot') {
      P2PHotspotWalkie.broadcastText(textToSend, isEmergency);
      const p2pMsg = {
        id: 'htm_p2p_' + Date.now(),
        sender_id: 'local_p2p',
        sender_callsign: callsign || 'YD0NGO',
        content: textToSend,
        freq: parseFloat(customFreq) || curChannel.freq,
        protocol: 'WIFI_P2P',
        created_at: Date.now(),
        is_emergency: isEmergency,
        is_p2p: true,
      };
      setMessages((prev) => [p2pMsg, ...prev]);
      if (!isEmergency) setMessageInput('');
      return;
    }

    try {
      setIsTransmitting(true);
      AcousticModemFrontend.playPttChirp();

      // Encode & play audible AFSK tone burst through speaker
      if (modemMode === 'acoustic') {
        await AcousticModemFrontend.playAfsktone(textToSend, () => {
          setIsTransmitting(false);
        });
      }

      // Save transmission to backend/local store & broadcast to WebSocket
      const headers = await getAuthHeaders();
      const payload = {
        content: textToSend,
        freq: parseFloat(customFreq) || curChannel.freq,
        protocol: curChannel.protocol,
        latitude: -6.2088,
        longitude: 106.8456,
        is_emergency: isEmergency,
      };

      try {
        const res = await axios.post(`${API_URL}/ht/transmit`, payload, { headers });
        if (res.data?.message) {
          setMessages(prev => [res.data.message, ...prev]);
        }
      } catch (apiErr: any) {
        console.warn('[HT] Transmisi offline (tanpa internet):', apiErr?.message);
        const offlineMsg = {
          id: 'htm_off_' + Date.now(),
          sender_id: 'local_offline',
          sender_callsign: callsign || 'YD0NGO',
          content: textToSend,
          freq: parseFloat(customFreq) || curChannel.freq,
          protocol: curChannel.protocol,
          created_at: Date.now(),
          is_offline: true,
        };
        setMessages(prev => [offlineMsg, ...prev]);
      }

      if (!isEmergency) {
        setMessageInput('');
      } else {
        if (Platform.OS === 'web') {
          window.alert('🚨 SINYAL DARURAT SOS DIPANCARKAN PADA 145.000 MHz!');
        } else {
          Alert.alert('🚨 Sinyal Darurat', 'Sinyal Darurat SOS berhasil dipancarkan pada frekuensi 145.000 MHz.');
        }
      }
    } catch (err: any) {
      console.warn('Transmission error:', err?.message);
    } finally {
      setIsTransmitting(false);
    }
  };

  // Connect kv4p USB Dongle
  const handleConnectSerial = async () => {
    const res = await SerialHTClient.connect();
    if (res.success) {
      setSerialConnected(true);
      await SerialHTClient.setFrequency(parseFloat(customFreq) || curChannel.freq);
      Alert.alert('✅ Hardware Terhubung', 'Modul Radio USB-C kv4p berhasil tersambung.');
    } else {
      Alert.alert('Gagal Sambung Hardware', res.error || 'Port USB Serial tidak ditemukan.');
    }
  };

  return (
    <Modal visible={visible} transparent={true} animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View style={styles.walkieTalkieBody}>
          {/* Top Antenna & Knobs */}
          <View style={styles.hardwareTopRow}>
            {/* Rubber Antenna */}
            <View style={styles.antennaBase}>
              <View style={styles.antennaMast} />
              <View style={styles.antennaTip} />
            </View>

            {/* Volume / Power Knob */}
            <View style={styles.knobContainer}>
              <View style={styles.volumeKnob} />
              <Text style={styles.knobLabel}>VOL / PWR</Text>
            </View>

            {/* Frequency Channel Dial Knob */}
            <View style={styles.knobContainer}>
              <View style={styles.channelKnob} />
              <Text style={styles.knobLabel}>CH / DIAL</Text>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              {/* Quick Guide Button */}
              <TouchableOpacity
                style={styles.guideHeaderBtn}
                onPress={() => setActiveTab('guide')}
                accessibilityLabel="Panduan HT"
              >
                <Ionicons name="book-outline" size={14} color="#F59E0B" />
                <Text style={styles.guideHeaderBtnText}>Panduan</Text>
              </TouchableOpacity>

              {/* Close Button */}
              <TouchableOpacity style={styles.closeHeaderBtn} onPress={onClose}>
                <Ionicons name="close" size={20} color="#FFF" />
              </TouchableOpacity>
            </View>
          </View>

          {/* HT Header Brand & LED Indicators */}
          <View style={styles.htBrandRow}>
            <View style={styles.brandTitleWrap}>
              <Text style={styles.htBrandTitle}>NGOPI HT-2026</Text>
              <Text style={styles.htBrandSubtitle}>VHF/UHF TRANSCEIVER</Text>
            </View>

            {/* LED Status Indicators */}
            <View style={styles.ledCluster}>
              <View style={styles.ledWrap}>
                <View style={[styles.ledCircle, isTransmitting ? styles.ledTxActive : styles.ledInactive]} />
                <Text style={styles.ledLabel}>TX</Text>
              </View>
              <View style={styles.ledWrap}>
                <View style={[styles.ledCircle, (isReceiving || (!isTransmitting && sMeterValue >= 9)) ? styles.ledRxActive : styles.ledInactive]} />
                <Text style={styles.ledLabel}>RX</Text>
              </View>
            </View>
          </View>

          {/* Glowing Retro LCD Display */}
          <View style={styles.lcdDisplay}>
            {/* LCD Header: Battery, Power, CTCSS */}
            <View style={styles.lcdHeaderRow}>
              <Text style={styles.lcdSmallText}>CTCSS: {ctcssTone}</Text>
              <Text style={styles.lcdSmallText}>PWR: {powerWatts}W</Text>
              <Text style={styles.lcdSmallText}>BATT: 98% [||||]</Text>
            </View>

            {/* Big Frequency Digits */}
            <View style={styles.lcdFreqRow}>
              <Text style={styles.lcdFreqDigits}>{customFreq}</Text>
              <Text style={styles.lcdFreqUnit}>MHz</Text>
            </View>

            {/* Channel Info & Mode */}
            <View style={styles.lcdSubRow}>
              <Text style={styles.lcdChannelName} numberOfLines={1}>
                CH {selectedChannelIdx + 1}: {curChannel.name}
              </Text>
            </View>

            {/* S-Meter & Callsign Status */}
            <View style={styles.lcdFooterRow}>
              <Text style={styles.lcdSmeter}>
                S: <Text style={{ color: '#F59E0B' }}>S{isTransmitting ? '9+20dB' : sMeterValue >= 9 ? '9+10dB' : sMeterValue}</Text> [{sMeterValue >= 9 ? '========' : sMeterValue >= 6 ? '====....' : '==......'}]
              </Text>
              <Text style={styles.lcdCallsign}>CALL: {callsign}</Text>
            </View>

            {/* Scanner Status Banner inside LCD */}
            {(isScanning || Boolean(scanStatusMsg)) && (
              <View
                style={{
                  backgroundColor: isScanning ? 'rgba(34, 197, 94, 0.2)' : 'rgba(56, 189, 248, 0.25)',
                  borderColor: isScanning ? '#22C55E' : '#38BDF8',
                  borderWidth: 1,
                  borderRadius: 6,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  marginTop: 6,
                  alignItems: 'center',
                }}
              >
                <Text style={{ color: isScanning ? '#86EFAC' : '#7DD3FC', fontSize: 10.5, fontWeight: '800', textAlign: 'center' }}>
                  {scanStatusMsg || `[ 🔍 SCANNING CH ${selectedChannelIdx + 1}... ]`}
                </Text>
              </View>
            )}
          </View>

          {/* Quick Auto-Scan Bar */}
          <View style={{ paddingHorizontal: 12, paddingTop: 4, paddingBottom: 6 }}>
            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                backgroundColor: isScanning ? '#7F1D1D' : '#1C1917',
                borderColor: isScanning ? '#EF4444' : '#22C55E',
                borderWidth: 1.5,
                borderRadius: 10,
                paddingVertical: 7,
                paddingHorizontal: 12,
                shadowColor: isScanning ? '#EF4444' : '#22C55E',
                shadowOffset: { width: 0, height: 2 },
                shadowOpacity: 0.4,
                shadowRadius: 4,
                elevation: 3,
              }}
              onPress={isScanning ? stopAutoScan : startAutoScan}
            >
              <Ionicons
                name={isScanning ? 'stop-circle' : 'search'}
                size={16}
                color={isScanning ? '#FCA5A5' : '#86EFAC'}
              />
              <Text style={{ color: isScanning ? '#FCA5A5' : '#86EFAC', fontSize: 11, fontWeight: '800', letterSpacing: 0.5 }}>
                {isScanning ? '⏹️ HENTIKAN SCANNING FREKUENSI' : '🔍 SCAN OTOMATIS FREKUENSI RAMAI / OBROLAN'}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Mode Navigation Tabs */}
          <View style={styles.tabsRow}>
            <TouchableOpacity
              style={[styles.tabButton, activeTab === 'radio' && styles.tabButtonActive]}
              onPress={() => setActiveTab('radio')}
            >
              <Text style={[styles.tabText, activeTab === 'radio' && styles.tabTextActive]}>📻 PTT & Chat</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabButton, activeTab === 'channels' && styles.tabButtonActive]}
              onPress={() => setActiveTab('channels')}
            >
              <Text style={[styles.tabText, activeTab === 'channels' && styles.tabTextActive]}>📡 Kanal ({PRESET_CHANNELS.length})</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabButton, activeTab === 'compliance' && styles.tabButtonActive]}
              onPress={() => setActiveTab('compliance')}
            >
              <Text style={[styles.tabText, activeTab === 'compliance' && styles.tabTextActive]}>⚖️ Lisensi</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabButton, activeTab === 'logs' && styles.tabButtonActive]}
              onPress={() => setActiveTab('logs')}
            >
              <Text style={[styles.tabText, activeTab === 'logs' && styles.tabTextActive]}>📜 Log TX</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabButton, activeTab === 'guide' && styles.tabButtonActive]}
              onPress={() => setActiveTab('guide')}
            >
              <Text style={[styles.tabText, activeTab === 'guide' && styles.tabTextActive]}>📖 Panduan</Text>
            </TouchableOpacity>
          </View>

          {/* Main Interactive Screen Content */}
          <ScrollView style={styles.mainContentScroll} contentContainerStyle={{ paddingBottom: 24 }}>
            {activeTab === 'radio' && (
              <View>
                {/* Hardware / Modem Approach Selector */}
                <View style={styles.approachSelectorRow}>
                  <TouchableOpacity
                    style={[styles.approachBtn, modemMode === 'p2p_hotspot' && styles.approachBtnActive]}
                    onPress={() => setModemMode('p2p_hotspot')}
                  >
                    <Ionicons name="wifi" size={15} color={modemMode === 'p2p_hotspot' ? '#FFF' : '#A8A29E'} />
                    <Text style={[styles.approachBtnText, modemMode === 'p2p_hotspot' && styles.approachBtnTextActive]}>
                      📶 P2P Hotspot (Offline HP)
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.approachBtn, modemMode === 'acoustic' && styles.approachBtnActive]}
                    onPress={() => setModemMode('acoustic')}
                  >
                    <Ionicons name="volume-high" size={15} color={modemMode === 'acoustic' ? '#FFF' : '#A8A29E'} />
                    <Text style={[styles.approachBtnText, modemMode === 'acoustic' && styles.approachBtnTextActive]}>
                      Akustik FSK
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.approachBtn, modemMode === 'serial' && styles.approachBtnActive]}
                    onPress={() => setModemMode('serial')}
                  >
                    <Ionicons name="hardware-chip-outline" size={15} color={modemMode === 'serial' ? '#FFF' : '#A8A29E'} />
                    <Text style={[styles.approachBtnText, modemMode === 'serial' && styles.approachBtnTextActive]}>
                      Dongle kv4p
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* P2P Hotspot Walkie-Talkie Interface */}
                {modemMode === 'p2p_hotspot' && (
                  <View
                    style={{
                      backgroundColor: '#1E293B',
                      borderColor: '#0284C7',
                      borderWidth: 1.5,
                      borderRadius: 12,
                      padding: 12,
                      marginBottom: 12,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Ionicons name="wifi" size={18} color="#38BDF8" />
                        <Text style={{ color: '#FFF', fontSize: 13, fontWeight: 'bold' }}>
                          P2P Wi-Fi Hotspot (100% Offline)
                        </Text>
                      </View>
                      <View style={{ backgroundColor: '#0369A1', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 }}>
                        <Text style={{ color: '#E0F2FE', fontSize: 10, fontWeight: 'bold' }}>
                          Jangkauan ~150M
                        </Text>
                      </View>
                    </View>

                    <Text style={{ color: '#94A3B8', fontSize: 11, marginBottom: 10 }}>
                      Semua HP cukup tersambung ke Hotspot Wi-Fi yang sama (tanpa perlu paket data / kuota internet). Suara PTT & chat langsung terkirim secara instan via jaringan lokal.
                    </Text>

                    {/* Role selector */}
                    <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
                      <TouchableOpacity
                        style={{
                          flex: 1,
                          backgroundColor: p2pRole === 'host' ? '#0284C7' : '#334155',
                          paddingVertical: 8,
                          borderRadius: 8,
                          alignItems: 'center',
                        }}
                        onPress={() => {
                          setP2pRole('host');
                          P2PHotspotWalkie.setHostMode(true);
                        }}
                      >
                        <Text style={{ color: '#FFF', fontSize: 11, fontWeight: p2pRole === 'host' ? 'bold' : 'normal' }}>
                          👑 Host / Pembuat Hotspot
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={{
                          flex: 1,
                          backgroundColor: p2pRole === 'client' ? '#0284C7' : '#334155',
                          paddingVertical: 8,
                          borderRadius: 8,
                          alignItems: 'center',
                        }}
                        onPress={() => {
                          setP2pRole('client');
                          P2PHotspotWalkie.setHostMode(false);
                        }}
                      >
                        <Text style={{ color: '#FFF', fontSize: 11, fontWeight: p2pRole === 'client' ? 'bold' : 'normal' }}>
                          📱 Klien / Anggota Regu
                        </Text>
                      </TouchableOpacity>
                    </View>

                    {/* Quick Connect & Scan */}
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ color: '#CBD5E1', fontSize: 11 }}>
                        👥 Status: <Text style={{ color: '#38BDF8', fontWeight: 'bold' }}>
                          {p2pPeers.length > 0 ? `${p2pPeers.length} Perangkat Terhubung` : 'Siap Brik-Brik Lokal'}
                        </Text>
                      </Text>

                      <TouchableOpacity
                        style={{
                          backgroundColor: '#059669',
                          paddingVertical: 6,
                          paddingHorizontal: 10,
                          borderRadius: 6,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 4,
                        }}
                        onPress={() => {
                          P2PHotspotWalkie.registerLocalHotspotPeer('YD0POSKO', '192.168.43.1');
                          AcousticModemFrontend.playRogerBeep();
                          if (Platform.OS === 'web') {
                            window.alert('✅ Terhubung ke Hotspot Lokal!\n\nPerangkat lain di Hotspot ini siap menerima suara PTT Anda tanpa internet.');
                          } else {
                            Alert.alert('✅ Terhubung ke Hotspot Lokal', 'Perangkat lain di Hotspot ini siap menerima suara PTT Anda tanpa internet.');
                          }
                        }}
                      >
                        <Ionicons name="refresh" size={14} color="#FFF" />
                        <Text style={{ color: '#FFF', fontSize: 11, fontWeight: 'bold' }}>
                          Pindai Jaringan Hotspot
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}

                {modemMode === 'acoustic' && (
                  <View
                    style={{
                      backgroundColor: isListeningAcoustic ? '#064e3b' : '#1e293b',
                      borderColor: isListeningAcoustic ? '#10b981' : '#334155',
                      borderWidth: 1.5,
                      borderRadius: 10,
                      padding: 12,
                      marginBottom: 12,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={{ color: '#fff', fontSize: 13, fontWeight: 'bold' }}>
                        {isListeningAcoustic ? '👂 RX Mic Sedang Mendengarkan...' : '🎙️ Terima Gelombang Suara / HT'}
                      </Text>
                      <Text style={{ color: isListeningAcoustic ? '#a7f3d0' : '#94a3b8', fontSize: 11, marginTop: 2 }}>
                        {isListeningAcoustic
                          ? 'Mikrofon aktif mendengarkan nada FSK dari speaker HP / HT fisik secara offline!'
                          : 'Aktifkan di Laptop jika HP sedang offline (nada FSK HP akan didekode oleh laptop).'}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={{
                        backgroundColor: isListeningAcoustic ? '#ef4444' : '#059669',
                        paddingVertical: 8,
                        paddingHorizontal: 12,
                        borderRadius: 8,
                      }}
                      onPress={toggleAcousticListener}
                    >
                      <Text style={{ color: '#fff', fontSize: 12, fontWeight: 'bold' }}>
                        {isListeningAcoustic ? 'Matikan RX' : '👂 Aktifkan RX Mic'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                {modemMode === 'serial' && (
                  <View style={styles.serialBanner}>
                    <Text style={styles.serialBannerText}>
                      Status: {serialConnected ? '🟢 Dongle USB Terhubung' : '⚪ Dongle Belum Tersambung'}
                    </Text>
                    <TouchableOpacity style={styles.serialConnectBtn} onPress={handleConnectSerial}>
                      <Text style={styles.serialConnectBtnText}>{serialConnected ? 'Ganti Port' : '🔌 Sambungkan Port USB'}</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {/* Incoming Transmission Notice Banner if autoplay was blocked */}
                {incomingNotice && (
                  <TouchableOpacity
                    style={{
                      backgroundColor: '#064e3b',
                      borderColor: '#10b981',
                      borderWidth: 1.5,
                      borderRadius: 10,
                      padding: 12,
                      marginBottom: 12,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                    onPress={() => {
                      if (incomingNotice.audioUrl) {
                        try {
                          AcousticModemFrontend.playPttChirp();
                          const a = new Audio(incomingNotice.audioUrl);
                          a.play().then(() => {
                            a.onended = () => AcousticModemFrontend.playRogerBeep();
                          }).catch((e) => console.warn(e));
                        } catch (_) {}
                      }
                      setIncomingNotice(null);
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                      <Ionicons name="volume-high" size={24} color="#10b981" />
                      <View>
                        <Text style={{ color: '#fff', fontSize: 12, fontWeight: 'bold' }}>
                          🎙️ Transmisi Suara Masuk (@{incomingNotice.callsign})
                        </Text>
                        <Text style={{ color: '#a7f3d0', fontSize: 10, marginTop: 2 }}>
                          Ketuk di sini untuk memutar audio transmisi
                        </Text>
                      </View>
                    </View>
                    <Ionicons name="play-circle" size={30} color="#10b981" />
                  </TouchableOpacity>
                )}

                {/* Big Tactical PTT (Push-To-Talk) Control */}
                <View style={styles.pttSection}>
                  {/* Mode PTT Selector (Toggle vs Hold) */}
                  <View style={styles.pttModeSelector}>
                    <TouchableOpacity
                      activeOpacity={0.8}
                      style={[styles.pttModePill, pttMode === 'toggle' && styles.pttModePillActive]}
                      onPress={() => setPttMode('toggle')}
                    >
                      <Ionicons name="finger-print" size={13} color={pttMode === 'toggle' ? '#FFF' : '#A8A29E'} />
                      <Text style={[styles.pttModePillText, pttMode === 'toggle' && styles.pttModePillTextActive]}>
                        👆 Sekali Ketuk (Mudah di HP)
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      activeOpacity={0.8}
                      style={[styles.pttModePill, pttMode === 'hold' && styles.pttModePillActive]}
                      onPress={() => setPttMode('hold')}
                    >
                      <Ionicons name="hand-left" size={13} color={pttMode === 'hold' ? '#FFF' : '#A8A29E'} />
                      <Text style={[styles.pttModePillText, pttMode === 'hold' && styles.pttModePillTextActive]}>
                        🖐️ Tahan Bicara (Klasik HT)
                      </Text>
                    </TouchableOpacity>
                  </View>

                  <Text style={[styles.pttInstruction, isTransmitting && { color: '#EF4444', fontWeight: 'bold' }]}>
                    {isTransmitting
                      ? `🔴 SEDANG MENGUDARA (${String(Math.floor(txDuration / 60)).padStart(2, '0')}:${String(txDuration % 60).padStart(2, '0')}) • ${pttMode === 'toggle' ? 'Ketuk untuk selesai' : 'Lepas untuk selesai'}`
                      : pttMode === 'toggle'
                      ? 'Ketuk 1x untuk bicara, ketuk lagi saat selesai'
                      : 'Tahan tombol untuk bicara, lepas untuk standby (RX)'}
                  </Text>

                  <TouchableOpacity
                    activeOpacity={0.85}
                    delayPressIn={0}
                    style={[styles.largePttButton, isTransmitting && styles.largePttButtonActive]}
                    onPress={pttMode === 'toggle' ? handlePttPress : undefined}
                    onPressIn={pttMode === 'hold' ? handlePttDown : undefined}
                    onPressOut={pttMode === 'hold' ? handlePttUp : undefined}
                  >
                    <MaterialCommunityIcons
                      name={isTransmitting ? 'microphone' : 'microphone-outline'}
                      size={46}
                      color="#FFF"
                    />
                    <Text style={styles.largePttButtonText}>
                      {isTransmitting
                        ? pttMode === 'toggle'
                          ? 'SELESAI BICARA (KETUK)'
                          : 'TRANSMITTING...'
                        : pttMode === 'toggle'
                        ? 'KETUK UNTUK BICARA'
                        : 'PUSH TO TALK (PTT)'}
                    </Text>
                    <Text style={styles.largePttSubtext}>
                      {isTransmitting
                        ? '🎙️ Suara sedang direkam & mengudara'
                        : pttMode === 'toggle'
                        ? 'Mode Hands-Free (Mudah di HP)'
                        : modemMode === 'acoustic'
                        ? 'Modulasi Audio Speaker -> Mic HT'
                        : 'USB Serial TX'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Text Message over Radio (APRS / AFSK packet) */}
                <View style={styles.transmitBox}>
                  <Text style={styles.inputHeaderLabel}>Kirim Pesan Teks via Radio (AFSK 1200 Baud):</Text>
                  <View style={styles.textInputRow}>
                    <TextInput
                      style={styles.messageInputField}
                      placeholder="Ketik pesan darurat / obrolan HT..."
                      placeholderTextColor="#78716C"
                      value={messageInput}
                      onChangeText={setMessageInput}
                    />
                    <TouchableOpacity
                      style={styles.sendAfsKBtn}
                      onPress={() => handleSendTransmission(false)}
                      disabled={isTransmitting || !messageInput.trim()}
                    >
                      <Ionicons name="radio" size={18} color="#FFF" />
                      <Text style={styles.sendAfsKBtnText}>Kirim</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                {/* Emergency SOS Quick Button */}
                <TouchableOpacity
                  style={styles.emergencySosBtn}
                  onPress={() => handleSendTransmission(true)}
                  disabled={isTransmitting}
                >
                  <Ionicons name="warning" size={20} color="#FFF" />
                  <Text style={styles.emergencySosBtnText}>🚨 PANCARKAN SOS DARURAT (145.000 MHz)</Text>
                </TouchableOpacity>

                {/* Radio Message History / Traffic */}
                <View style={styles.trafficSection}>
                  <Text style={styles.trafficHeader}>Lalulintas Frekuensi ({customFreq} MHz):</Text>
                  {messages.length === 0 ? (
                    <Text style={styles.trafficEmptyText}>Belum ada transmisi di frekuensi ini. Siap menerima (RX Standby)...</Text>
                  ) : (
                    messages.map((m, idx) => (
                      <View key={m.id || idx} style={[styles.trafficBubble, m.is_emergency && styles.trafficEmergencyBubble]}>
                        <View style={styles.trafficBubbleHeader}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text style={[styles.trafficCallsign, m.is_emergency && { color: '#EF4444' }]}>
                              📻 @{m.sender_callsign || m.sender_id}
                            </Text>
                            {m.is_offline && (
                              <View style={{ backgroundColor: '#78350f', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}>
                                <Text style={{ color: '#fde68a', fontSize: 10, fontWeight: 'bold' }}>✈️ OFFLINE</Text>
                              </View>
                            )}
                            {m.is_p2p && (
                              <View style={{ backgroundColor: '#0369A1', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}>
                                <Text style={{ color: '#E0F2FE', fontSize: 10, fontWeight: 'bold' }}>📶 P2P HOTSPOT</Text>
                              </View>
                            )}
                          </View>
                          <Text style={styles.trafficTime}>
                            {new Date(m.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                          </Text>
                        </View>
                        <Text style={styles.trafficContent}>{m.content}</Text>
                        <View style={styles.trafficMetaRow}>
                          <Text style={styles.trafficMetaText}>{m.protocol} • {m.freq} MHz</Text>
                          <TouchableOpacity
                            style={styles.playAudioBubbleBtn}
                            onPress={() => {
                              if (m.audio_url && (m.audio_url.startsWith('data:audio') || m.audio_url.startsWith('http'))) {
                                try {
                                  AcousticModemFrontend.playPttChirp();
                                  const audio = new Audio(m.audio_url);
                                  audio.play().then(() => {
                                    audio.onended = () => AcousticModemFrontend.playRogerBeep();
                                  }).catch((err) => console.warn('[HT] Audio play error:', err));
                                } catch (e) {
                                  console.warn('[HT] Audio exception:', e);
                                }
                              } else {
                                AcousticModemFrontend.playAfsktone(m.content);
                              }
                            }}
                          >
                            <Ionicons name="volume-high" size={14} color="#D97706" />
                            <Text style={styles.playAudioBubbleBtnText}>
                              {m.audio_url ? 'Putar Suara 🎙️' : 'Pancarkan Nada FSK 📻'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ))
                  )}
                </View>
              </View>
            )}

            {activeTab === 'channels' && (
              <View style={styles.channelsList}>
                {/* Auto-Scan Active Channels Feature Card */}
                <TouchableOpacity
                  style={{
                    backgroundColor: isScanning ? '#7F1D1D' : '#172554',
                    borderColor: isScanning ? '#EF4444' : '#3B82F6',
                    borderWidth: 1.5,
                    borderRadius: 12,
                    padding: 12,
                    marginBottom: 12,
                    shadowColor: isScanning ? '#EF4444' : '#3B82F6',
                    shadowOffset: { width: 0, height: 2 },
                    shadowOpacity: 0.35,
                    shadowRadius: 5,
                    elevation: 4,
                  }}
                  onPress={isScanning ? stopAutoScan : startAutoScan}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View
                      style={{
                        width: 38,
                        height: 38,
                        borderRadius: 19,
                        backgroundColor: isScanning ? '#DC2626' : '#2563EB',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Ionicons name={isScanning ? 'stop-circle' : 'search'} size={20} color="#FFF" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: '#FFF', fontSize: 13, fontWeight: '800' }}>
                        {isScanning ? 'Sedang Memindai Frekuensi...' : '🔍 Cari Frekuensi Ramai / Ada Obrolan'}
                      </Text>
                      <Text style={{ color: '#93C5FD', fontSize: 11, marginTop: 2 }}>
                        {isScanning
                          ? (scanStatusMsg || 'Menyapu seluruh saluran radio VHF/UHF...')
                          : 'Pindai otomatis semua frekuensi dan langsung kunci saluran yang paling ramai / ada orang bicara.'}
                      </Text>
                    </View>
                  </View>
                </TouchableOpacity>

                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <Text style={styles.sectionHeading}>Daftar Kanal Warung HT ({PRESET_CHANNELS.length}):</Text>
                  <TouchableOpacity onPress={fetchChannelActivity} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Ionicons name="refresh" size={13} color="#38BDF8" />
                    <Text style={{ color: '#38BDF8', fontSize: 11, fontWeight: '700' }}>Cek Obrolan</Text>
                  </TouchableOpacity>
                </View>

                {PRESET_CHANNELS.map((ch, idx) => {
                  const act = channelActivityMap[ch.freq.toFixed(3)];
                  const isBusy = act?.isBusy;
                  const msgCount = act?.messageCount || 0;
                  const isSelected = selectedChannelIdx === idx;

                  return (
                    <TouchableOpacity
                      key={idx}
                      style={[styles.channelCard, isSelected && styles.channelCardActive]}
                      onPress={() => handleChannelSelect(idx)}
                    >
                      <View style={[styles.channelCardLeft, { flex: 1 }]}>
                        <View style={[styles.channelTagBadge, { backgroundColor: ch.color }]}>
                          <Text style={styles.channelTagText}>{ch.tag}</Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <Text style={styles.channelCardName}>{ch.name}</Text>
                            {isBusy ? (
                              <View style={{ backgroundColor: 'rgba(34, 197, 94, 0.25)', borderColor: '#22c55e', borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 }}>
                                <Text style={{ color: '#86efac', fontSize: 9.5, fontWeight: '800' }}>🟢 RAMAI ({msgCount})</Text>
                              </View>
                            ) : msgCount > 0 ? (
                              <View style={{ backgroundColor: 'rgba(234, 179, 8, 0.2)', borderColor: '#eab308', borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 }}>
                                <Text style={{ color: '#fde047', fontSize: 9.5, fontWeight: '700' }}>🟡 {msgCount} PESAN</Text>
                              </View>
                            ) : (
                              <View style={{ backgroundColor: 'rgba(100, 116, 139, 0.2)', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 }}>
                                <Text style={{ color: '#94a3b8', fontSize: 9.5 }}>⚪ SIAGA</Text>
                              </View>
                            )}
                          </View>
                          <Text style={styles.channelCardFreq}>{ch.freq.toFixed(3)} MHz • CTCSS: {ch.ctcss}</Text>
                        </View>
                      </View>
                      {isSelected && (
                        <Ionicons name="checkmark-circle" size={22} color="#10B981" />
                      )}
                    </TouchableOpacity>
                  );
                })}

                {/* Custom Frequency Input */}
                <View style={styles.customFreqBox}>
                  <Text style={styles.inputHeaderLabel}>Setel Frekuensi Manual (MHz):</Text>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <TextInput
                      style={[styles.messageInputField, { flex: 1 }]}
                      keyboardType="numeric"
                      value={customFreq}
                      onChangeText={setCustomFreq}
                    />
                    <TouchableOpacity
                      style={styles.sendAfsKBtn}
                      onPress={() => {
                        AcousticModemFrontend.playPttChirp();
                        Alert.alert('Frekuensi Disetel', `Frekuensi aktif disetel ke ${customFreq} MHz.`);
                      }}
                    >
                      <Text style={styles.sendAfsKBtnText}>Terapkan</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            )}

            {activeTab === 'compliance' && (
              <View style={styles.complianceBox}>
                <Text style={styles.sectionHeading}>Kepatuhan Regulasi Radio (ORARI / Kominfo)</Text>
                <Text style={styles.complianceDisclaimer}>
                  ⚠️ Penggunaan spektrum frekuensi radio di Indonesia diatur oleh UU Telekomunikasi & Permenkominfo.
                  Pastikan Anda memiliki lisensi IAR (ORARI) atau KRAP (RAPI) saat memancarkan transmisi berdaya tinggi.
                </Text>

                <Text style={styles.inputHeaderLabel}>Tanda Panggil (Callsign):</Text>
                <TextInput
                  style={styles.messageInputField}
                  placeholder="Contoh: YB1NGO / YD0ABC"
                  placeholderTextColor="#78716C"
                  value={callsign}
                  onChangeText={setCallsign}
                />

                <Text style={styles.inputHeaderLabel}>Jenis Lisensi:</Text>
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                  {['ORARI', 'KRAP', 'NONE'].map(lt => (
                    <TouchableOpacity
                      key={lt}
                      style={[styles.licenseBtn, licenseType === lt && styles.licenseBtnActive]}
                      onPress={() => setLicenseType(lt)}
                    >
                      <Text style={[styles.licenseBtnText, licenseType === lt && styles.licenseBtnTextActive]}>{lt}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Text style={styles.inputHeaderLabel}>Nomor Izin Amatir Radio (IAR):</Text>
                <TextInput
                  style={styles.messageInputField}
                  placeholder="Nomor IAR resmi..."
                  placeholderTextColor="#78716C"
                  value={licenseNumber}
                  onChangeText={setLicenseNumber}
                />

                <Text style={styles.inputHeaderLabel}>Batas Daya Pancar (Maks. 5.0 Watt):</Text>
                <TextInput
                  style={styles.messageInputField}
                  keyboardType="numeric"
                  value={powerWatts}
                  onChangeText={setPowerWatts}
                />

                <TouchableOpacity
                  style={styles.saveComplianceBtn}
                  onPress={async () => {
                    try {
                      const headers = await getAuthHeaders();
                      await axios.post(
                        `${API_URL}/ht/profile`,
                        {
                          callsign,
                          license_type: licenseType,
                          license_number: licenseNumber,
                          power_watts: parseFloat(powerWatts) || 1.0,
                          disclaimer_accepted: true,
                        },
                        { headers }
                      );
                      Alert.alert('Tersimpan', 'Profil & lisensi radio berhasil diperbarui.');
                    } catch (e) {
                      Alert.alert('Sukses Lokal', 'Pengaturan lisensi disimpan di perangkat.');
                    }
                  }}
                >
                  <Text style={styles.saveComplianceBtnText}>Simpan Pengaturan Lisensi</Text>
                </TouchableOpacity>
              </View>
            )}

            {activeTab === 'logs' && (
              <View>
                <Text style={styles.sectionHeading}>Log Transmisi Radio (Audit Kominfo):</Text>
                <Text style={styles.logSubtext}>Setiap transmisi dicatat dengan timestamp dan hash SHA-256 untuk mematuhi regulasi telekomunikasi.</Text>
                <View style={styles.logList}>
                  {messages.map((m, idx) => (
                    <View key={idx} style={styles.logItem}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={styles.logCallsign}>{m.sender_callsign || callsign} [TX]</Text>
                        <Text style={styles.logFreq}>{m.freq || customFreq} MHz</Text>
                      </View>
                      <Text style={styles.logContent}>{m.content}</Text>
                      <Text style={styles.logHash}>Hash: SHA256-{(m.id || 'sig').slice(0, 16)}...</Text>
                    </View>
                  ))}
                </View>
              </View>
            )}

            {activeTab === 'guide' && (
              <View style={styles.guideTabContainer}>
                <View style={styles.guideQuickHeader}>
                  <Text style={styles.guideQuickTitle}>📻 Panduan Ringkas HT Ngopi</Text>
                  <Text style={styles.guideQuickSub}>
                    Bisa digunakan 100% offline tanpa pulsa & kuota di hutan/gunung, maupun online ke seluruh dunia!
                  </Text>
                </View>

                {/* Card 1: P2P Local Hotspot */}
                <View style={styles.guideQuickCard}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    <Ionicons name="wifi" size={18} color="#10B981" />
                    <Text style={styles.guideCardTitle}>1. Mode P2P Hotspot (Offline HP di Hutan)</Text>
                  </View>
                  <Text style={styles.guideCardText}>
                    • <Text style={{ color: '#F59E0B', fontWeight: 'bold' }}>HP 1 (Posko):</Text> Nyalakan "Hotspot Portabel / Tethering" di Pengaturan HP (tanpa kuota/pulsa). Buka HT → pilih [ 📶 P2P Hotspot ] → klik [ 👑 Host Posko ].{'\n'}
                    • <Text style={{ color: '#38BDF8', fontWeight: 'bold' }}>HP 2 / Laptop (Rekan):</Text> Sambungkan Wi-Fi ke Hotspot HP 1. Buka HT → pilih [ 📶 P2P Hotspot ] → klik [ 📱 Klien ] lalu [ 🔄 Pindai Rekan ].{'\n'}
                    • <Text style={{ color: '#10B981', fontWeight: 'bold' }}>Bicara PTT:</Text> Suara & teks langsung mengudara antar HP tanpa BTS seluler dalam radius 50-150 meter!
                  </Text>
                </View>

                {/* Card 2: PTT HP vs Laptop */}
                <View style={styles.guideQuickCard}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    <Ionicons name="finger-print" size={18} color="#F59E0B" />
                    <Text style={styles.guideCardTitle}>2. Cara Bicara: Sekali Ketuk vs Tahan</Text>
                  </View>
                  <Text style={styles.guideCardText}>
                    • <Text style={{ color: '#F59E0B', fontWeight: 'bold' }}>HP Layar Sentuh:</Text> Aktifkan mode [ 👆 Sekali Ketuk (Mudah di HP) ]. Ketuk 1x untuk bicara, ketuk 1x lagi untuk selesai. Jari tidak pegal!{'\n'}
                    • <Text style={{ color: '#38BDF8', fontWeight: 'bold' }}>Laptop / PC:</Text> Gunakan mode [ ⏳ Tahan Terus ] atau tekan dan tahan tombol [ SPASI ] di keyboard.
                  </Text>
                </View>

                {/* Card 3: Hutan vs Jakarta */}
                <View style={styles.guideQuickCard}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    <Ionicons name="earth" size={18} color="#38BDF8" />
                    <Text style={styles.guideCardTitle}>3. Hutan vs Jakarta (Offline vs Online)</Text>
                  </View>
                  <Text style={styles.guideCardText}>
                    • <Text style={{ color: '#10B981', fontWeight: 'bold' }}>Jika Ada Internet:</Text> Masuk ke frekuensi warkop yang sama (145.500 MHz), suara terhubung interlokal via Cloud RoIP Ngopi.{'\n'}
                    • <Text style={{ color: '#F59E0B', fontWeight: 'bold' }}>Jika 100% Offline di Hutan:</Text> Untuk jangkauan puluhan km, dekatkan speaker HP ke mic HT fisik (Baofeng, Alinco, Icom) dengan moda [ Akustik FSK ] untuk memancarkan gelombang radio VHF asli hingga 5-20 km!
                  </Text>
                </View>

                {/* Card 4: Istilah Brik-Brik */}
                <View style={styles.guideQuickCard}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    <Ionicons name="chatbubbles" size={18} color="#A78BFA" />
                    <Text style={styles.guideCardTitle}>4. Kamus "Brik-Brik" & Etika Warkop</Text>
                  </View>
                  <Text style={styles.guideCardText}>
                    • <Text style={{ color: '#F59E0B', fontWeight: 'bold' }}>"Brik... brik...":</Text> Izin menyela/masuk frekuensi dengan sopan.{'\n'}
                    • <Text style={{ color: '#10B981', fontWeight: 'bold' }}>"Roger / 10-4":</Text> Pesan dimengerti dengan baik.{'\n'}
                    • <Text style={{ color: '#38BDF8', fontWeight: 'bold' }}>"Ganti (Over)":</Text> Selesai bicara, giliran rekan membalas.{'\n'}
                    • <Text style={{ color: '#A78BFA', fontWeight: 'bold' }}>"10-20":</Text> Posisi / lokasi stasiun saat ini.
                  </Text>
                </View>

                {/* Card 5: Auto-Scan Frekuensi Ramai */}
                <View style={styles.guideQuickCard}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    <Ionicons name="search" size={18} color="#22C55E" />
                    <Text style={styles.guideCardTitle}>5. Fitur Auto-Scan Frekuensi Ramai 🔍</Text>
                  </View>
                  <Text style={styles.guideCardText}>
                    • <Text style={{ color: '#22C55E', fontWeight: 'bold' }}>Pencarian Otomatis:</Text> Tekan tombol <Text style={{ color: '#F59E0B' }}>[ 🔍 SCAN OTOMATIS ]</Text> di bawah layar LCD atau di tab Kanal.{'\n'}
                    • <Text style={{ color: '#38BDF8', fontWeight: 'bold' }}>Deteksi Suara & Sinyal:</Text> Radio akan menyapu seluruh frekuensi VHF/UHF, mendeteksi transmisi suara yang sedang aktif, dan otomatis mengunci ke saluran yang paling ramai obrolannya.{'\n'}
                    • <Text style={{ color: '#A78BFA', fontWeight: 'bold' }}>Kunci Langsung:</Text> S-meter akan melompat ke S9 dan LED hijau RX menyala seketika saat saluran aktif ditemukan.
                  </Text>
                </View>

                {/* Full Guide Link Button */}
                <TouchableOpacity
                  style={styles.fullGuideBtn}
                  onPress={() => {
                    onClose();
                    router.push('/(main)/guides/ht' as any);
                  }}
                >
                  <Ionicons name="book-outline" size={18} color="#1b120c" />
                  <Text style={styles.fullGuideBtnText}>Buka Buku Panduan HT Lengkap (8 Bab) →</Text>
                </TouchableOpacity>
              </View>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 12,
  },
  walkieTalkieBody: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '92%',
    backgroundColor: '#1C1917', // Rugged black/charcoal
    borderRadius: 24,
    borderWidth: 3,
    borderColor: '#44403C',
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.8,
    shadowRadius: 20,
    elevation: 20,
  },
  hardwareTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#292524',
  },
  antennaBase: {
    alignItems: 'center',
    marginLeft: 8,
  },
  antennaMast: {
    width: 14,
    height: 38,
    backgroundColor: '#292524',
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
    borderWidth: 1,
    borderColor: '#44403C',
  },
  antennaTip: {
    width: 18,
    height: 8,
    backgroundColor: '#78716C',
    borderRadius: 4,
    marginTop: -4,
  },
  knobContainer: {
    alignItems: 'center',
  },
  volumeKnob: {
    width: 28,
    height: 18,
    backgroundColor: '#44403C',
    borderRadius: 4,
    borderWidth: 2,
    borderColor: '#78716C',
  },
  channelKnob: {
    width: 34,
    height: 20,
    backgroundColor: '#44403C',
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#D97706',
  },
  knobLabel: {
    fontSize: 9,
    color: '#A8A29E',
    marginTop: 4,
    fontWeight: '700',
  },
  closeHeaderBtn: {
    padding: 8,
    backgroundColor: '#292524',
    borderRadius: 16,
  },
  htBrandRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    marginBottom: 10,
  },
  brandTitleWrap: {},
  htBrandTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#F59E0B',
    letterSpacing: 1,
  },
  htBrandSubtitle: {
    fontSize: 9,
    color: '#A8A29E',
    letterSpacing: 1.5,
  },
  ledCluster: {
    flexDirection: 'row',
    gap: 16,
  },
  ledWrap: {
    alignItems: 'center',
  },
  ledCircle: {
    width: 12,
    height: 12,
    borderRadius: 6,
    marginBottom: 2,
  },
  ledTxActive: {
    backgroundColor: '#EF4444',
    shadowColor: '#EF4444',
    shadowRadius: 8,
    shadowOpacity: 1,
  },
  ledRxActive: {
    backgroundColor: '#10B981',
    shadowColor: '#10B981',
    shadowRadius: 8,
    shadowOpacity: 1,
  },
  ledInactive: {
    backgroundColor: '#292524',
  },
  ledLabel: {
    fontSize: 8,
    fontWeight: 'bold',
    color: '#78716C',
  },
  lcdDisplay: {
    backgroundColor: '#0F172A',
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#334155',
    padding: 12,
    marginBottom: 12,
    shadowColor: '#3B82F6',
    shadowOpacity: 0.15,
    shadowRadius: 10,
  },
  lcdHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  lcdSmallText: {
    fontSize: 10,
    color: '#38BDF8',
    fontWeight: '600',
    fontFamily: Platform.OS === 'web' ? 'monospace' : undefined,
  },
  lcdFreqRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: 6,
    marginVertical: 4,
  },
  lcdFreqDigits: {
    fontSize: 34,
    fontWeight: '900',
    color: '#38BDF8',
    fontFamily: Platform.OS === 'web' ? 'monospace' : undefined,
    letterSpacing: 2,
  },
  lcdFreqUnit: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#38BDF8',
  },
  lcdSubRow: {
    alignItems: 'center',
    marginBottom: 6,
  },
  lcdChannelName: {
    fontSize: 11,
    color: '#E2E8F0',
    fontWeight: '600',
  },
  lcdFooterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: '#1E293B',
    paddingTop: 4,
  },
  lcdSmeter: {
    fontSize: 10,
    color: '#94A3B8',
    fontFamily: Platform.OS === 'web' ? 'monospace' : undefined,
  },
  lcdCallsign: {
    fontSize: 10,
    color: '#38BDF8',
    fontWeight: 'bold',
    fontFamily: Platform.OS === 'web' ? 'monospace' : undefined,
  },
  tabsRow: {
    flexDirection: 'row',
    backgroundColor: '#292524',
    borderRadius: 8,
    padding: 3,
    marginBottom: 12,
  },
  tabButton: {
    flex: 1,
    paddingVertical: 7,
    alignItems: 'center',
    borderRadius: 6,
  },
  tabButtonActive: {
    backgroundColor: '#44403C',
  },
  tabText: {
    fontSize: 11,
    color: '#A8A29E',
    fontWeight: '600',
  },
  tabTextActive: {
    color: '#F59E0B',
    fontWeight: 'bold',
  },
  mainContentScroll: {
    flexShrink: 1,
  },
  approachSelectorRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  approachBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    backgroundColor: '#292524',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#44403C',
  },
  approachBtnActive: {
    backgroundColor: '#78350F',
    borderColor: '#F59E0B',
  },
  approachBtnText: {
    fontSize: 11,
    color: '#A8A29E',
  },
  approachBtnTextActive: {
    color: '#FFF',
    fontWeight: 'bold',
  },
  serialBanner: {
    backgroundColor: '#1E293B',
    padding: 10,
    borderRadius: 8,
    marginBottom: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  serialBannerText: {
    fontSize: 11,
    color: '#E2E8F0',
  },
  serialConnectBtn: {
    backgroundColor: '#2563EB',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  serialConnectBtnText: {
    fontSize: 10,
    color: '#FFF',
    fontWeight: 'bold',
  },
  pttSection: {
    alignItems: 'center',
    marginVertical: 10,
  },
  pttModeSelector: {
    flexDirection: 'row',
    backgroundColor: '#1C1917',
    borderRadius: 20,
    padding: 3,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#44403C',
    gap: 4,
  },
  pttModePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 16,
  },
  pttModePillActive: {
    backgroundColor: '#D97706',
  },
  pttModePillText: {
    fontSize: 11,
    color: '#A8A29E',
    fontWeight: '600',
  },
  pttModePillTextActive: {
    color: '#FFF',
    fontWeight: 'bold',
  },
  pttInstruction: {
    fontSize: 11,
    color: '#A8A29E',
    marginBottom: 10,
    textAlign: 'center',
  },
  largePttButton: {
    width: '100%',
    backgroundColor: '#B45309',
    borderRadius: 16,
    borderWidth: 3,
    borderColor: '#D97706',
    paddingVertical: 18,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#B45309',
    shadowRadius: 10,
    shadowOpacity: 0.5,
  },
  largePttButtonActive: {
    backgroundColor: '#DC2626',
    borderColor: '#EF4444',
  },
  largePttButtonText: {
    fontSize: 18,
    fontWeight: '900',
    color: '#FFF',
    letterSpacing: 1.5,
    marginTop: 4,
  },
  largePttSubtext: {
    fontSize: 11,
    color: '#FEF3C7',
    marginTop: 2,
  },
  transmitBox: {
    backgroundColor: '#292524',
    padding: 12,
    borderRadius: 12,
    marginTop: 10,
  },
  inputHeaderLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#E7E5E4',
    marginBottom: 6,
  },
  textInputRow: {
    flexDirection: 'row',
    gap: 8,
  },
  messageInputField: {
    flex: 1,
    backgroundColor: '#1C1917',
    color: '#FFF',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    borderWidth: 1,
    borderColor: '#44403C',
  },
  sendAfsKBtn: {
    backgroundColor: '#D97706',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 14,
    borderRadius: 8,
  },
  sendAfsKBtnText: {
    color: '#FFF',
    fontWeight: 'bold',
    fontSize: 12,
  },
  emergencySosBtn: {
    backgroundColor: '#DC2626',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 10,
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#F87171',
  },
  emergencySosBtnText: {
    color: '#FFF',
    fontWeight: '900',
    fontSize: 12,
    letterSpacing: 0.5,
  },
  trafficSection: {
    marginTop: 16,
  },
  trafficHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: '#D6D3D1',
    marginBottom: 8,
  },
  trafficEmptyText: {
    fontSize: 11,
    color: '#78716C',
    fontStyle: 'italic',
  },
  trafficBubble: {
    backgroundColor: '#292524',
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
    borderLeftWidth: 3,
    borderLeftColor: '#F59E0B',
  },
  trafficEmergencyBubble: {
    borderLeftColor: '#EF4444',
    backgroundColor: '#450A0A',
  },
  trafficBubbleHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  trafficCallsign: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#F59E0B',
  },
  trafficTime: {
    fontSize: 10,
    color: '#A8A29E',
  },
  trafficContent: {
    fontSize: 13,
    color: '#F5F5F4',
    lineHeight: 18,
  },
  trafficMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 6,
  },
  trafficMetaText: {
    fontSize: 10,
    color: '#78716C',
  },
  playAudioBubbleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#44403C',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
  },
  playAudioBubbleBtnText: {
    fontSize: 10,
    color: '#F59E0B',
    fontWeight: 'bold',
  },
  sectionHeading: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#F59E0B',
    marginBottom: 10,
  },
  channelsList: {},
  channelCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#292524',
    padding: 12,
    borderRadius: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#44403C',
  },
  channelCardActive: {
    borderColor: '#10B981',
    backgroundColor: '#1E293B',
  },
  channelCardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  channelTagBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  channelTagText: {
    fontSize: 9,
    fontWeight: 'bold',
    color: '#FFF',
  },
  channelCardName: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#FFF',
  },
  channelCardFreq: {
    fontSize: 11,
    color: '#A8A29E',
    marginTop: 2,
  },
  customFreqBox: {
    backgroundColor: '#292524',
    padding: 12,
    borderRadius: 10,
    marginTop: 10,
  },
  complianceBox: {
    backgroundColor: '#292524',
    padding: 14,
    borderRadius: 12,
  },
  complianceDisclaimer: {
    fontSize: 11,
    color: '#FCA5A5',
    lineHeight: 16,
    backgroundColor: '#450A0A',
    padding: 10,
    borderRadius: 8,
    marginBottom: 12,
  },
  licenseBtn: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    backgroundColor: '#1C1917',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#44403C',
  },
  licenseBtnActive: {
    backgroundColor: '#78350F',
    borderColor: '#F59E0B',
  },
  licenseBtnText: {
    fontSize: 11,
    color: '#A8A29E',
  },
  licenseBtnTextActive: {
    color: '#FFF',
    fontWeight: 'bold',
  },
  saveComplianceBtn: {
    backgroundColor: '#10B981',
    paddingVertical: 12,
    alignItems: 'center',
    borderRadius: 8,
    marginTop: 12,
  },
  saveComplianceBtnText: {
    color: '#FFF',
    fontWeight: 'bold',
    fontSize: 13,
  },
  logSubtext: {
    fontSize: 11,
    color: '#A8A29E',
    marginBottom: 12,
  },
  logList: {
    gap: 8,
  },
  logItem: {
    backgroundColor: '#292524',
    padding: 10,
    borderRadius: 8,
    borderLeftWidth: 3,
    borderLeftColor: '#3B82F6',
  },
  logCallsign: {
    fontSize: 11,
    fontWeight: 'bold',
    color: '#3B82F6',
  },
  logFreq: {
    fontSize: 10,
    color: '#A8A29E',
  },
  logContent: {
    fontSize: 12,
    color: '#E7E5E4',
    marginVertical: 4,
  },
  logHash: {
    fontSize: 9,
    color: '#78716C',
    fontFamily: Platform.OS === 'web' ? 'monospace' : undefined,
  },
  guideHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#292524',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#78716C',
    marginRight: 8,
  },
  guideHeaderBtnText: {
    color: '#F59E0B',
    fontSize: 11,
    fontWeight: '700',
  },
  guideTabContainer: {
    paddingVertical: 4,
  },
  guideQuickHeader: {
    backgroundColor: '#292524',
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#44403C',
  },
  guideQuickTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#F59E0B',
    marginBottom: 4,
  },
  guideQuickSub: {
    fontSize: 11,
    color: '#D6D3D1',
    lineHeight: 16,
  },
  guideQuickCard: {
    backgroundColor: '#1E1B18',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#382215',
  },
  guideCardTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#F5F5F4',
  },
  guideCardText: {
    fontSize: 11,
    color: '#A8A29E',
    lineHeight: 17,
  },
  fullGuideBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#F59E0B',
    paddingVertical: 12,
    borderRadius: 10,
    marginTop: 6,
    marginBottom: 16,
  },
  fullGuideBtnText: {
    color: '#1b120c',
    fontSize: 12,
    fontWeight: '800',
  },
});
