import { coffee } from '../src/theme/coffee';
import { useLanguage } from '../src/utils/i18n';
import React from 'react';
import { ScrollView, Text, StyleSheet, View, TouchableOpacity } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

export default function TermsOfServiceScreen() {
  const { t } = useLanguage();
  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton} accessibilityLabel={t('common.back')}>
          <Ionicons name="arrow-back" size={24} color={coffee.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('navigation.terms')}</Text>
      </View>
      <ScrollView style={styles.content} contentContainerStyle={styles.scrollContent}>
        <Text style={styles.title}>{t('Syarat & Ketentuan Ngopi', 'Ngopi Terms & Conditions')}</Text>
        <Text style={styles.tagline}>{t('"ngobrol paling intim" — https://ngopi.top', '"most intimate conversations" — https://ngopi.top')}</Text>
        <Text style={styles.date}>{t('Terakhir diperbarui: 10 Oktober 2026', 'Last updated: October 10, 2026')}</Text>

        <Text style={styles.sectionTitle}>{t('1. Penerimaan Ketentuan', '1. Acceptance of Terms')}</Text>
        <Text style={styles.paragraph}>
          {t(
            'Dengan mendaftar, mengakses, atau menggunakan aplikasi Ngopi, Anda menyetujui untuk terikat dengan Syarat dan Ketentuan ini. Jika Anda tidak menyetujui ketentuan ini, Anda dipersilakan untuk tidak menggunakan layanan kami.',
            'By registering, accessing, or using the Ngopi application, you agree to be bound by these Terms & Conditions. If you do not agree, please discontinue use of our services.'
          )}
        </Text>

        <Text style={styles.sectionTitle}>{t('2. Deskripsi Layanan', '2. Service Description')}</Text>
        <Text style={styles.paragraph}>
          {t(
            'Ngopi adalah platform komunikasi privat dan warkop virtual yang mengedepankan obrolan tenang, autentik, dan bebas tekanan media sosial. Fitur mencakup pesan terenkripsi ujung-ke-ujung (E2EE), Jukebox Warung, Suara Latar (Ambient), panggilan suara/video sejawat, dan integrasi mikro-transaksi Bamboochain (BMC).',
            'Ngopi is a private communication platform and virtual coffee lounge focused on calm, authentic conversation without social-media noise. Features include end-to-end encrypted messaging (E2EE), Lounge Jukebox, Ambient Sounds, peer voice/video calls, and Bamboochain (BMC) micro-transaction integration.'
          )}
        </Text>

        <Text style={styles.sectionTitle}>{t('3. Tata Krama Warung Kopi & Etika Pengguna', '3. Coffee Lounge Etiquette & User Conduct')}</Text>
        <Text style={styles.paragraph}>
          {t(
            'Kami menjunjung tinggi kenyamanan bersama seperti suasana nongkrong di warkop yang ramah dan saling menghargai. Pengguna dilarang keras untuk:\n- Mengirim spam, phishing, penipuan, atau materi yang melanggar hukum.\n- Melakukan pelecehan, ancaman, atau ujaran kebencian kepada pengguna lain.\n- Berupaya merusak infrastruktur, mengeksploitasi bug sistem, atau menyebarkan malware.',
            'We uphold mutual respect and a warm lounge atmosphere. Users are strictly prohibited from:\n- Sending spam, phishing, fraud, or unlawful content.\n- Harassing, threatening, or directing hate speech at other users.\n- Attempting to damage infrastructure, exploit bugs, or distribute malware.'
          )}
        </Text>

        <Text style={styles.sectionTitle}>{t('4. Kepemilikan Konten & Kunci Privat', '4. Content Ownership & Private Keys')}</Text>
        <Text style={styles.paragraph}>
          {t(
            'Anda memegang kendali penuh atas akun dan konten Anda. Karena Ngopi menggunakan enkripsi ujung-ke-ujung, Anda bertanggung jawab menjaga keamanan kunci sandi dan cadangan data perangkat Anda.',
            'You retain full control over your account and content. Because Ngopi uses end-to-end encryption, you are responsible for safeguarding your passkeys and device backups.'
          )}
        </Text>

        <Text style={styles.sectionTitle}>{t('5. Fitur Warung & Jukebox', '5. Lounge & Jukebox Features')}</Text>
        <Text style={styles.paragraph}>
          {t(
            'Musik dan audio yang diputar melalui Jukebox Warung dan Ambient Sound ditujukan untuk hiburan bersama dalam komunitas warkop secara wajar. Hak cipta lagu tetap milik pencipta/penyedia aslinya.',
            'Music and audio played through the Lounge Jukebox and Ambient Sound are intended for reasonable shared community enjoyment. Copyright remains with the original creators/providers.'
          )}
        </Text>

        <Text style={styles.sectionTitle}>{t('6. Perubahan Ketentuan', '6. Changes to Terms')}</Text>
        <Text style={styles.paragraph}>
          {t(
            'Kami dapat memperbarui Syarat dan Ketentuan ini sewaktu-waktu demi meningkatkan kenyamanan dan keamanan pengguna. Pembaruan akan selalu diumumkan secara transparan di aplikasi.',
            'We may update these Terms & Conditions from time to time to improve user comfort and security. Updates will always be announced transparently within the app.'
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
