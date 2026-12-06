import { coffee } from '../src/theme/coffee';
import { useLanguage } from '../src/utils/i18n';
import React from 'react';
import { ScrollView, Text, StyleSheet, View, TouchableOpacity } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

export default function PrivacyPolicyScreen() {
  const { t } = useLanguage();
  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton} accessibilityLabel={t('common.back')}>
          <Ionicons name="arrow-back" size={24} color={coffee.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('Kebijakan Privasi', 'Privacy Policy')}</Text>
      </View>
      <ScrollView style={styles.content} contentContainerStyle={styles.scrollContent}>
        <Text style={styles.title}>{t('Kebijakan Privasi Ngopi', 'Ngopi Privacy Policy')}</Text>
        <Text style={styles.tagline}>{t('"ngobrol paling intim" — https://ngopi.top', '"most intimate conversations" — https://ngopi.top')}</Text>
        <Text style={styles.date}>{t('Terakhir diperbarui: 10 Oktober 2026', 'Last updated: October 10, 2026')}</Text>

        <Text style={styles.sectionTitle}>{t('1. Komitmen Privasi Kami', '1. Our Privacy Commitment')}</Text>
        <Text style={styles.paragraph}>
          {t(
            'Ngopi dirancang sebagai ruang komunikasi privat, tenang, dan bermakna untuk semua generasi (Gen Z, Gen Alpha, hingga para penikmat obrolan santai warkop). Privasi dan ketenangan Anda adalah prioritas mutlak kami.',
            'Ngopi is designed as a private, calm, and meaningful communication space for all generations. Your privacy and peace of mind are our highest priority.'
          )}
        </Text>

        <Text style={styles.sectionTitle}>{t('2. Enkripsi Ujung-ke-Ujung (End-to-End Encryption / E2EE)', '2. End-to-End Encryption (E2EE)')}</Text>
        <Text style={styles.paragraph}>
          {t(
            '- Seluruh pesan pribadi, catatan suara, dan berkas dienkripsi menggunakan standar kriptografi modern (X25519 TweetNaCl dan AES-256-GCM).\n- Kunci enkripsi privat Anda hanya disimpan di perangkat Anda sendiri. Pihak server maupun pihak ketiga mana pun tidak dapat membaca isi pesan Anda.',
            '- All private messages, voice notes, and files are encrypted using modern cryptographic standards (X25519 TweetNaCl and AES-256-GCM).\n- Your private encryption keys are stored solely on your own device. Neither the server nor any third party can read your messages.'
          )}
        </Text>

        <Text style={styles.sectionTitle}>{t('3. Tanpa Nomor Telepon', '3. No Phone Number Required')}</Text>
        <Text style={styles.paragraph}>
          {t(
            'Ngopi tidak pernah meminta nomor telepon pribadi Anda. Pendaftaran dilakukan secara mandiri dengan username privat atau akun terdesentralisasi Bamboochain, sehingga identitas dunia nyata Anda tetap aman dan terlindungi dari spam maupun pelacakan komersial.',
            'Ngopi never asks for your personal phone number. Registration uses a private username or decentralized Bamboochain account so your real-world identity stays protected from spam and commercial tracking.'
          )}
        </Text>

        <Text style={styles.sectionTitle}>{t('4. Tidak Ada Penjualan Data atau Iklan', '4. No Data Selling or Ads')}</Text>
        <Text style={styles.paragraph}>
          {t(
            'Kami tidak pernah menjual, menyewakan, atau memonetisasi data pribadi, riwayat percakapan, atau kontak Anda kepada pihak mana pun. Tidak ada pelacak iklan pihak ketiga di dalam aplikasi Ngopi.',
            'We never sell, rent, or monetize your personal data, chat history, or contacts to any party. There are no third-party ad trackers in Ngopi.'
          )}
        </Text>

        <Text style={styles.sectionTitle}>{t('5. Penyimpanan Data & Warung Kopi', '5. Data Storage & Coffee Lounge')}</Text>
        <Text style={styles.paragraph}>
          {t(
            '- Data interaksi publik di Warung Kopi (seperti lagu di Jukebox Warung, buku tamu, dan reaksi emoji) disimpan untuk memfasilitasi interaksi komunitas yang hangat.\n- Anda memiliki kendali penuh atas akun Anda dan dapat menghapus akun beserta data riwayat kapan saja melalui menu pengaturan profil.',
            '- Public Coffee Lounge interactions (such as Jukebox tracks, guestbook entries, and emoji reactions) are stored to support community engagement.\n- You have full control over your account and can delete your account and history anytime via profile settings.'
          )}
        </Text>

        <Text style={styles.sectionTitle}>{t('6. Keamanan & Kepatuhan', '6. Security & Compliance')}</Text>
        <Text style={styles.paragraph}>
          {t(
            'Seluruh komunikasi jaringan diproteksi melalui protokol terenkripsi HTTPS dan WSS (Secure WebSockets). Jika Anda memiliki pertanyaan mengenai privasi, Anda dapat menghubungi tim kami melalui Warkop NgopiCS.',
            'All network communication is protected with encrypted HTTPS and WSS (Secure WebSockets) protocols. If you have privacy questions, please contact our team via NgopiCS.'
          )}
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: coffee.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 50,
    paddingBottom: 15,
    paddingHorizontal: 20,
    backgroundColor: coffee.surface,
    borderBottomWidth: 1,
    borderBottomColor: coffee.border,
  },
  backButton: {
    marginRight: 15,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: coffee.text,
  },
  content: {
    flex: 1,
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
    maxWidth: 720,
    alignSelf: 'center',
    width: '100%',
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: coffee.accent,
    marginBottom: 4,
  },
  tagline: {
    fontSize: 14,
    fontStyle: 'italic',
    color: coffee.muted,
    marginBottom: 6,
  },
  date: {
    fontSize: 13,
    color: coffee.secondary,
    marginBottom: 20,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: 'bold',
    color: coffee.text,
    marginTop: 20,
    marginBottom: 8,
  },
  paragraph: {
    fontSize: 15,
    color: coffee.secondary,
    lineHeight: 24,
  },
});
