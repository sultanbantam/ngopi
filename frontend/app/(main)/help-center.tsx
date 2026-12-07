import { coffee } from '../../src/theme/coffee';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import axios from 'axios';
import { router } from 'expo-router';
import { API_URL, getAuthHeaders } from '../../src/utils/api';
import { socketService } from '../../src/utils/socket';
import { useLanguage } from '../../src/utils/i18n';

type PlatformItem = {
  id: string;
  name: string;
  display_name: string;
  description: string;
  website_url: string;
  icon?: string | null;
};

type FaqItem = {
  id: string;
  question: string;
  answer: string;
  keywords: string[];
};

type TicketItem = {
  id: string;
  title: string;
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  created_at: string;
  updated_at: string;
  platform: PlatformItem;
  assigned_agent?: { display_name: string } | null;
};

type TicketMessage = {
  id: string;
  content: string;
  is_internal: boolean;
  created_at: string;
  sender: {
    id: string;
    display_name: string;
    username: string;
    role?: string;
  };
};

const getStatusLabel = (status: TicketItem['status'], t: (idText: string, enText: string) => string) => {
  switch (status) {
    case 'open': return t('Terbuka', 'Open');
    case 'in_progress': return t('Diproses', 'In Progress');
    case 'resolved': return t('Selesai', 'Resolved');
    case 'closed': return t('Ditutup', 'Closed');
  }
};

const statusColors: Record<TicketItem['status'], string> = {
  open: coffee.accent,
  in_progress: coffee.warning,
  resolved: coffee.accent,
  closed: coffee.secondary,
};

const formatDate = (iso: string, lang: 'id' | 'en') => new Date(iso).toLocaleString(lang === 'en' ? 'en-US' : 'id-ID', { dateStyle: 'medium', timeStyle: 'short' });

export default function HelpCenterScreen() {
  const { t, lang } = useLanguage();
  const { width } = useWindowDimensions();
  const isCompact = width < 768;
  const [loading, setLoading] = useState(true);
  const [platforms, setPlatforms] = useState<PlatformItem[]>([]);
  const [selectedPlatformId, setSelectedPlatformId] = useState('');
  const [faqs, setFaqs] = useState<FaqItem[]>([]);
  const [faqLoading, setFaqLoading] = useState(false);
  const [expandedFaqId, setExpandedFaqId] = useState('');
  const [question, setQuestion] = useState('');
  const [ticketTitle, setTicketTitle] = useState('');
  const [aiAnswer, setAiAnswer] = useState<any>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState('');
  const [messages, setMessages] = useState<TicketMessage[]>([]);
  const [reply, setReply] = useState('');
  const [saving, setSaving] = useState(false);

  const selectedPlatform = useMemo(
    () => platforms.find((platform) => platform.id === selectedPlatformId) || null,
    [platforms, selectedPlatformId]
  );

  const selectedTicket = useMemo(
    () => tickets.find((ticket) => ticket.id === selectedTicketId) || null,
    [tickets, selectedTicketId]
  );

  const loadTickets = async () => {
    const headers = await getAuthHeaders();
    const response = await axios.get(`${API_URL}/tickets/my`, { headers });
    setTickets(response.data);
    if (!selectedTicketId && response.data[0]?.id) setSelectedTicketId(response.data[0].id);
  };

  const loadMessages = async (ticketId: string) => {
    if (!ticketId) return;
    const headers = await getAuthHeaders();
    const response = await axios.get(`${API_URL}/tickets/${ticketId}/messages`, { headers });
    setMessages(response.data);
  };

  useEffect(() => {
    const init = async () => {
      try {
        const headers = await getAuthHeaders();
        const [platformResponse, ticketResponse] = await Promise.all([
          axios.get(`${API_URL}/platforms`, { headers }),
          axios.get(`${API_URL}/tickets/my`, { headers }),
        ]);
        const orderedPlatforms = [...platformResponse.data].sort((left: PlatformItem, right: PlatformItem) => {
          if (left.name === 'bamboochat') return -1;
          if (right.name === 'bamboochat') return 1;
          return left.display_name.localeCompare(right.display_name);
        });
        setPlatforms(orderedPlatforms);
        setTickets(ticketResponse.data);
        const preferredPlatform = orderedPlatforms[0];
        if (preferredPlatform?.id) setSelectedPlatformId(preferredPlatform.id);
        if (ticketResponse.data[0]?.id) setSelectedTicketId(ticketResponse.data[0].id);
      } catch (error) {
        console.error('Help center init error:', error);
      } finally {
        setLoading(false);
      }
    };

    init();
  }, []);

  useEffect(() => {
    if (!selectedPlatformId) {
      setFaqs([]);
      return;
    }

    let active = true;
    const loadFaqs = async () => {
      try {
        setFaqLoading(true);
        const headers = await getAuthHeaders();
        const response = await axios.get(API_URL + '/faqs', {
          headers,
          params: { platform_id: selectedPlatformId },
        });
        if (!active) return;
        const nextFaqs = Array.isArray(response.data) ? response.data : [];
        setFaqs(nextFaqs);
        setExpandedFaqId(nextFaqs[0]?.id || '');
      } catch (error) {
        console.error('Load FAQs failed:', error);
        if (active) setFaqs([]);
      } finally {
        if (active) setFaqLoading(false);
      }
    };

    loadFaqs();
    return () => { active = false; };
  }, [selectedPlatformId]);

  useEffect(() => {
    if (!selectedTicketId) {
      setMessages([]);
      return;
    }

    loadMessages(selectedTicketId);

    let active = true;
    const setupSocket = async () => {
      const socket = await socketService.connect();
      if (!socket || !active) return;

      const handleTicketMessage = (message: TicketMessage) => {
        setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message]);
      };
      const handleTicketUpdated = (payload: { ticket_id?: string }) => {
        if (!payload?.ticket_id || payload.ticket_id === selectedTicketId) {
          loadTickets().catch(console.error);
        }
      };

      socket.emit('join_ticket', selectedTicketId);
      socket.on('ticket_message', handleTicketMessage);
      socket.on('ticket_updated', handleTicketUpdated);
      socket.on('ticket_status_changed', handleTicketUpdated);

      return () => {
        socket.off('ticket_message', handleTicketMessage);
        socket.off('ticket_updated', handleTicketUpdated);
        socket.off('ticket_status_changed', handleTicketUpdated);
      };
    };

    let cleanup: undefined | (() => void);
    setupSocket().then((fn) => { cleanup = fn; });

    return () => {
      active = false;
      cleanup?.();
    };
  }, [selectedTicketId]);

  const askAi = async () => {
    if (!question.trim()) return;
    try {
      setAiLoading(true);
      const headers = await getAuthHeaders();
      const response = await axios.post(`${API_URL}/ai/query`, {
        question: question.trim(),
        platform_id: selectedPlatformId || undefined,
      }, { headers });
      setAiAnswer(response.data);
      setTicketTitle(question.trim().slice(0, 80));
    } catch (error) {
      console.error('AI query failed:', error);
    } finally {
      setAiLoading(false);
    }
  };

  const createTicket = async () => {
    if (!selectedPlatformId || !question.trim()) return;
    try {
      setSaving(true);
      const headers = await getAuthHeaders();
      const response = await axios.post(`${API_URL}/tickets`, {
        platform_id: selectedPlatformId,
        title: ticketTitle.trim() || question.trim().slice(0, 80),
        message: question.trim(),
        is_escalated: Boolean(aiAnswer?.suggest_ticket),
      }, { headers });
      setTickets((current) => [response.data, ...current.filter((ticket) => ticket.id !== response.data.id)]);
      setSelectedTicketId(response.data.id);
      setQuestion('');
      setAiAnswer(null);
    } catch (error) {
      console.error('Create ticket failed:', error);
    } finally {
      setSaving(false);
    }
  };

  const sendReply = async () => {
    if (!selectedTicketId || !reply.trim()) return;
    const content = reply.trim();
    setReply('');

    const socket = await socketService.connect();
    if (socket?.connected) {
      socket.emit('ticket_send_message', { ticket_id: selectedTicketId, content });
      return;
    }

    const headers = await getAuthHeaders();
    const response = await axios.post(`${API_URL}/tickets/${selectedTicketId}/messages`, { content }, { headers });
    setMessages((current) => [...current, response.data]);
  };

  const closeTicket = async () => {
    if (!selectedTicketId) return;
    const headers = await getAuthHeaders();
    const response = await axios.patch(`${API_URL}/tickets/${selectedTicketId}/close`, {}, { headers });
    setTickets((current) => current.map((ticket) => ticket.id === response.data.id ? response.data : ticket));
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={coffee.accent} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={t('Kembali ke Warung Kopi', 'Back to Warung Kopi')} onPress={() => router.replace('/(main)/warkop')} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 16, minHeight: 48 }}>
        <Ionicons name="arrow-back" size={22} color={coffee.accent} />
        <Text style={{ color: coffee.accent, fontWeight: '700' }}>{t('Kembali ke Warung Kopi', 'Back to Warung Kopi')}</Text>
      </TouchableOpacity>
      <View style={[styles.header, isCompact && styles.headerCompact]}>
        <View>
          <Text style={styles.title}>{t('Pusat Bantuan', 'Help Center')}</Text>
          <Text style={styles.subtitle}>{t('NgopiCS AI dan tiket dukungan ekosistem', 'NgopiCS AI and ecosystem support tickets')}</Text>
        </View>
        <View style={[styles.liveBadge, isCompact && styles.liveBadgeCompact]}>
          <Ionicons name="headset-outline" size={16} color={coffee.accent} />
          <Text style={styles.liveBadgeText}>NgopiCS Online</Text>
        </View>
      </View>

      <View style={[styles.contentGrid, isCompact && styles.contentGridCompact]}>
        <View style={[styles.platformPanel, isCompact && styles.platformPanelCompact]}>
          <Text style={styles.sectionTitle}>{t('Platform', 'Platforms')}</Text>
          <FlatList
            data={platforms}
            horizontal={isCompact}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={isCompact ? styles.platformListCompact : undefined}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => {
              const active = item.id === selectedPlatformId;
              return (
                <TouchableOpacity style={[styles.platformItem, isCompact && styles.platformItemCompact, active && styles.platformItemActive]} onPress={() => setSelectedPlatformId(item.id)}>
                  <View style={styles.platformIcon}><Text style={styles.platformIconText}>{item.icon || item.display_name.slice(0, 2)}</Text></View>
                  <View style={styles.platformInfo}>
                    <Text style={styles.platformName}>{item.display_name}</Text>
                    {!isCompact && <Text style={styles.platformLink}>{item.website_url}</Text>}
                  </View>
                </TouchableOpacity>
              );
            }}
          />
        </View>

        <ScrollView style={styles.mainPanel} contentContainerStyle={[styles.mainContent, isCompact && styles.mainContentCompact]}>
          <View style={[styles.faqPanel, isCompact && styles.panelCompact]}>
            <View style={styles.faqHeaderRow}>
              <View>
                <Text style={styles.sectionTitle}>{t('Tutorial dan FAQ', 'Tutorials & FAQ')}</Text>
                <Text style={styles.faqSubtitle}>{selectedPlatform ? t('Panduan ', 'Guide: ') + selectedPlatform.display_name : t('Pilih platform', 'Select a platform')}</Text>
              </View>
              <View style={styles.faqCountBadge}>
                <Text style={styles.faqCountText}>{faqs.length} {t('artikel', 'articles')}</Text>
              </View>
            </View>

            {faqLoading ? (
              <ActivityIndicator color={coffee.accent} />
            ) : faqs.length > 0 ? (
              faqs.map((item) => {
                const expanded = item.id === expandedFaqId;
                return (
                  <View key={item.id} style={styles.faqItem}>
                    <TouchableOpacity style={styles.faqQuestionRow} onPress={() => setExpandedFaqId(expanded ? '' : item.id)}>
                      <Text style={styles.faqQuestion}>{item.question}</Text>
                      <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={coffee.accent} />
                    </TouchableOpacity>
                    {expanded && <Text style={styles.faqAnswer}>{item.answer}</Text>}
                  </View>
                );
              })
            ) : (
              <Text style={styles.emptyText}>{t('FAQ untuk platform ini belum tersedia.', 'FAQs for this platform are not available yet.')}</Text>
            )}
          </View>

          <View style={[styles.aiPanel, isCompact && styles.panelCompact]}>
            <Text style={styles.sectionTitle}>NgopiCS AI</Text>
            {selectedPlatform && <Text style={styles.platformDescription}>{selectedPlatform.description}</Text>}
            <TextInput
              style={styles.questionInput}
              value={question}
              onChangeText={setQuestion}
              placeholder={t('Tulis pertanyaan atau keluhan', 'Write your question or issue')}
              placeholderTextColor={coffee.muted}
              multiline
            />
            <View style={styles.actionRow}>
              <TouchableOpacity style={[styles.primaryButton, aiLoading && styles.buttonDisabled]} onPress={askAi} disabled={aiLoading || !question.trim()}>
                <Ionicons name="sparkles-outline" size={16} color={coffee.text} />
                <Text style={styles.primaryButtonText}>{aiLoading ? t('Memeriksa', 'Checking...') : t('Tanya AI', 'Ask AI')}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.secondaryButton, saving && styles.buttonDisabled]} onPress={createTicket} disabled={saving || !question.trim()}>
                <Ionicons name="ticket-outline" size={16} color={coffee.accent} />
                <Text style={styles.secondaryButtonText}>{saving ? t('Membuat', 'Creating...') : t('Buat Tiket', 'Create Ticket')}</Text>
              </TouchableOpacity>
            </View>
            {aiAnswer && (
              <View style={styles.answerBox}>
                <Text style={styles.answerMeta}>{t('Kepercayaan', 'Confidence')} {Math.round((aiAnswer.confidence || 0) * 100)}% {aiAnswer.suggest_ticket ? t('- Disarankan tiket', '- Ticket recommended') : t('- Terjawab FAQ', '- Answered by FAQ')}</Text>
                <Text style={styles.answerText}>{aiAnswer.answer}</Text>
              </View>
            )}
          </View>

          <View style={styles.ticketPanel}>
            <View style={styles.ticketHeaderRow}>
              <Text style={styles.sectionTitle}>{t('Tiket Saya', 'My Tickets')}</Text>
              <Text style={styles.ticketCount}>{tickets.length} {t('tiket', 'tickets')}</Text>
            </View>
            <FlatList
              horizontal
              showsHorizontalScrollIndicator={false}
              data={tickets}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.ticketList}
              renderItem={({ item }) => (
                <TouchableOpacity style={[styles.ticketCard, item.id === selectedTicketId && styles.ticketCardActive]} onPress={() => setSelectedTicketId(item.id)}>
                  <Text style={styles.ticketPlatform}>{item.platform.display_name}</Text>
                  <Text style={styles.ticketTitle} numberOfLines={2}>{item.title}</Text>
                  <View style={[styles.statusPill, { borderColor: statusColors[item.status] }]}>
                    <Text style={[styles.statusText, { color: statusColors[item.status] }]}>{getStatusLabel(item.status, t)}</Text>
                  </View>
                </TouchableOpacity>
              )}
              ListEmptyComponent={<Text style={styles.emptyText}>{t('Belum ada tiket.', 'No tickets yet.')}</Text>}
            />
          </View>

          {selectedTicket && (
            <View style={styles.threadPanel}>
              <View style={styles.threadHeader}>
                <View>
                  <Text style={styles.threadTitle}>{selectedTicket.title}</Text>
                  <Text style={styles.threadMeta}>{selectedTicket.platform.display_name} - {formatDate(selectedTicket.updated_at, lang)}</Text>
                </View>
                {selectedTicket.status !== 'closed' && (
                  <TouchableOpacity style={styles.closeButton} onPress={closeTicket}>
                    <Ionicons name="checkmark-done-outline" size={16} color={coffee.text} />
                    <Text style={styles.closeButtonText}>{t('Tutup', 'Close')}</Text>
                  </TouchableOpacity>
                )}
              </View>

              {messages.map((message) => {
                const staff = message.sender?.role === 'admin' || message.sender?.role === 'agent';
                return (
                  <View key={message.id} style={[styles.messageBubble, staff ? styles.staffBubble : styles.userBubble]}>
                    <Text style={styles.messageSender}>{staff ? 'NgopiCS' : message.sender.display_name}</Text>
                    <Text style={styles.messageText}>{message.content}</Text>
                    <Text style={styles.messageTime}>{formatDate(message.created_at, lang)}</Text>
                  </View>
                );
              })}

              {selectedTicket.status !== 'closed' && (
                <View style={styles.replyRow}>
                  <TextInput
                    style={styles.replyInput}
                    value={reply}
                    onChangeText={setReply}
                    placeholder={t('Balas tiket', 'Reply to ticket')}
                    placeholderTextColor={coffee.muted}
                    multiline
                  />
                  <TouchableOpacity style={styles.sendReplyButton} onPress={sendReply} disabled={!reply.trim()}>
                    <Ionicons name="send" size={18} color={coffee.text} />
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: coffee.background,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: coffee.background,
  },
  header: {
    minHeight: 76,
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: coffee.surface,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    color: coffee.text,
    fontSize: 22,
    fontWeight: '800',
  },
  subtitle: {
    color: coffee.secondary,
    marginTop: 3,
    fontSize: 13,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1,
    borderColor: coffee.highlight,
    backgroundColor: coffee.highlight,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  liveBadgeText: {
    color: coffee.accent,
    fontWeight: '700',
    fontSize: 12,
  },
  headerCompact: {
    minHeight: 98,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 10,
  },
  liveBadgeCompact: {
    alignSelf: 'flex-start',
  },
  contentGrid: {
    flex: 1,
    flexDirection: 'row',
    minWidth: 0,
  },
  contentGridCompact: {
    flexDirection: 'column',
  },
  platformPanel: {
    width: 280,
    borderRightWidth: 1,
    borderBottomWidth: 0,
    borderColor: coffee.surface,
    padding: 14,
  },
  platformPanelCompact: {
    width: '100%',
    maxHeight: 126,
    borderRightWidth: 0,
    borderBottomWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  platformListCompact: {
    paddingRight: 10,
  },
  faqPanel: {
    backgroundColor: coffee.surface,
    borderWidth: 1,
    borderColor: coffee.highlight,
    borderRadius: 12,
    padding: 16,
  },
  faqHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  faqSubtitle: {
    color: coffee.secondary,
    fontSize: 12,
  },
  faqCountBadge: {
    backgroundColor: coffee.highlight,
    borderWidth: 1,
    borderColor: coffee.highlight,
    borderRadius: 12,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  faqCountText: {
    color: coffee.accent,
    fontSize: 11,
    fontWeight: '700',
  },
  faqItem: {
    borderTopWidth: 1,
    borderTopColor: coffee.surface,
  },
  faqQuestionRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 11,
  },
  faqQuestion: {
    flex: 1,
    color: coffee.text,
    fontSize: 14,
    fontWeight: '700',
  },
  faqAnswer: {
    color: coffee.secondary,
    fontSize: 13,
    lineHeight: 20,
    paddingBottom: 14,
  },
  sectionTitle: {
    color: coffee.text,
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 10,
  },
  platformItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 8,
    marginBottom: 7,
    backgroundColor: coffee.surface,
    borderWidth: 1,
    borderColor: coffee.surface,
  },
  platformItemCompact: {
    width: 154,
    minHeight: 52,
    marginRight: 8,
    marginBottom: 0,
    padding: 7,
  },
  platformItemActive: {
    borderColor: coffee.accent,
    backgroundColor: coffee.highlight,
  },
  platformIcon: {
    width: 38,
    height: 38,
    borderRadius: 8,
    backgroundColor: coffee.button,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  platformIconText: {
    color: coffee.text,
    fontWeight: '900',
    fontSize: 12,
  },
  platformInfo: {
    flex: 1,
    minWidth: 0,
  },
  platformName: {
    color: coffee.text,
    fontWeight: '800',
    fontSize: 13,
  },
  platformLink: {
    color: coffee.muted,
    fontSize: 11,
    marginTop: 2,
  },
  mainPanel: {
    flex: 1,
  },
  mainContent: {
    padding: 16,
    gap: 14,
  },
  mainContentCompact: {
    width: '100%',
    padding: 10,
    gap: 10,
  },
  panelCompact: {
    width: '100%',
    padding: 12,
  },
  aiPanel: {
    backgroundColor: coffee.surface,
    borderRadius: 8,
    padding: 14,
    borderWidth: 1,
    borderColor: coffee.surface,
  },
  platformDescription: {
    color: coffee.secondary,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 10,
  },
  questionInput: {
    minHeight: 100,
    backgroundColor: coffee.background,
    color: coffee.text,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: coffee.border,
    padding: 12,
    fontSize: 14,
    textAlignVertical: 'top',
    outlineStyle: 'none',
  } as any,
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
    flexWrap: 'wrap',
  },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: coffee.button,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
  },
  primaryButtonText: {
    color: coffee.text,
    fontWeight: '800',
  },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1,
    borderColor: coffee.accent,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
  },
  secondaryButtonText: {
    color: coffee.accent,
    fontWeight: '800',
  },
  buttonDisabled: {
    opacity: 0.55,
  },
  answerBox: {
    marginTop: 12,
    borderLeftWidth: 3,
    borderLeftColor: coffee.accent,
    backgroundColor: coffee.highlight,
    padding: 12,
    borderRadius: 8,
  },
  answerMeta: {
    color: coffee.accent,
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 6,
  },
  answerText: {
    color: coffee.accent,
    lineHeight: 20,
  },
  ticketPanel: {
    backgroundColor: coffee.surface,
    borderRadius: 8,
    padding: 14,
    borderWidth: 1,
    borderColor: coffee.surface,
  },
  ticketHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  ticketCount: {
    color: coffee.muted,
    fontSize: 12,
  },
  ticketList: {
    gap: 10,
  },
  ticketCard: {
    width: 210,
    minHeight: 118,
    backgroundColor: coffee.background,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: coffee.border,
    padding: 12,
  },
  ticketCardActive: {
    borderColor: coffee.accent,
  },
  ticketPlatform: {
    color: coffee.accent,
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 6,
  },
  ticketTitle: {
    color: coffee.text,
    fontWeight: '800',
    minHeight: 38,
  },
  statusPill: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginTop: 10,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '800',
  },
  emptyText: {
    color: coffee.muted,
    paddingVertical: 20,
  },
  threadPanel: {
    backgroundColor: coffee.surface,
    borderRadius: 8,
    padding: 14,
    borderWidth: 1,
    borderColor: coffee.surface,
  },
  threadHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 12,
  },
  threadTitle: {
    color: coffee.text,
    fontSize: 16,
    fontWeight: '900',
  },
  threadMeta: {
    color: coffee.muted,
    fontSize: 12,
    marginTop: 4,
  },
  closeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: coffee.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    alignSelf: 'flex-start',
  },
  closeButtonText: {
    color: coffee.text,
    fontWeight: '800',
    fontSize: 12,
  },
  messageBubble: {
    maxWidth: '86%',
    borderRadius: 8,
    padding: 10,
    marginBottom: 8,
  },
  userBubble: {
    alignSelf: 'flex-end',
    backgroundColor: coffee.button,
  },
  staffBubble: {
    alignSelf: 'flex-start',
    backgroundColor: coffee.surface,
  },
  messageSender: {
    color: coffee.accent,
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 4,
  },
  messageText: {
    color: coffee.text,
    lineHeight: 20,
  },
  messageTime: {
    color: coffee.secondary,
    fontSize: 10,
    marginTop: 6,
  },
  replyRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    marginTop: 8,
  },
  replyInput: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    backgroundColor: coffee.background,
    color: coffee.text,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: coffee.border,
    padding: 10,
    outlineStyle: 'none',
  } as any,
  sendReplyButton: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: coffee.button,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
