import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Linking,
  Platform,
} from 'react-native';
import { router } from 'expo-router';
import { Ionicons, MaterialIcons, FontAwesome5 } from '@expo/vector-icons';
import { coffee } from '../../../src/theme/coffee';
import BluetoothHTModal from '../../../src/components/BluetoothHTModal';
import EmergencySOSModal from '../../../src/components/EmergencySOSModal';
import { useLanguage } from '../../../src/utils/i18n';

interface FirstAidSection {
  id: string;
  number: number;
  icon: string;
  title: string;
  badge?: string;
  summary: string;
  steps: Array<{
    title: string;
    description: string;
    do?: string[];
    dont?: string[];
  }>;
}

type TranslateFn = (idText: string, enText: string) => string;

const getEmergencyNumbers = (t: TranslateFn) => [
  { name: t('Panggilan Darurat Terpadu', 'Unified Emergency Dispatch'), number: '112', icon: 'call', color: '#ef4444' },
  { name: t('Ambulans Kemenkes / PSC', 'Ambulance / Medical PSC'), number: '119', icon: 'medical', color: '#f87171' },
  { name: t('Basarnas (Pencarian & SAR)', 'National Search & Rescue (SAR)'), number: '115', icon: 'boat', color: '#f59e0b' },
  { name: t('Pemadam Kebakaran', 'Fire Department'), number: '113', icon: 'flame', color: '#f97316' },
  { name: t('Kepolisian RI', 'National Police'), number: '110', icon: 'shield', color: '#3b82f6' },
  { name: t('BNPB (Bencana Alam)', 'Disaster Mitigation (BNPB)'), number: '117', icon: 'warning', color: '#10b981' },
];

const getFirstAidData = (t: TranslateFn): FirstAidSection[] => [
  {
    id: 'prinsip-dasar',
    number: 1,
    icon: 'medkit-outline',
    title: t('Prinsip Dasar P3K (DRSABCD)', 'Basic First Aid Principles (DRSABCD)'),
    badge: t('Prosedur Utama', 'Primary Protocol'),
    summary: t(
      'Protokol penyelamatan nyawa internasional untuk menilai kondisi korban sebelum tindakan lanjutan.',
      'International life-saving protocol to assess a casualty before advanced intervention.'
    ),
    steps: [
      {
        title: t('1.1 Langkah Berurutan DRSABCD', '1.1 Sequential DRSABCD Steps'),
        description: t(
          '• D - Danger: Pastikan keselamatan diri sendiri, orang sekitar, dan korban dari bahaya (arus listrik, api, lalu lintas).\n• R - Response: Cek respon korban (panggil namanya, tepuk pundak dengan tegas).\n• S - Send for help: Hubungi nomor darurat 112 / 119 atau minta bantuan orang di sekitar.\n• A - Airway: Buka jalan napas dengan mendongakkan kepala dan mengangkat dagu (head-tilt chin-lift).\n• B - Breathing: Lihat, dengar, dan rasakan hembusan napas selama 10 detik.\n• C - CPR: Jika korban tidak bernapas, segera lakukan kompresi dada.\n• D - Defibrillator: Pasang AED (jika tersedia) dan ikuti instruksi suara.',
          '• D - Danger: Ensure safety for yourself, bystanders, and the casualty from hazards (electricity, fire, traffic).\n• R - Response: Check responsiveness (call their name, firmly tap their shoulders).\n• S - Send for help: Call emergency services (112 / 119 / 911) or ask bystanders for help.\n• A - Airway: Open the airway using head-tilt chin-lift.\n• B - Breathing: Look, listen, and feel for normal breathing for 10 seconds.\n• C - CPR: If not breathing, start chest compressions immediately.\n• D - Defibrillator: Attach an AED (if available) and follow voice prompts.'
        ),
        do: [
          t('Selalu utamakan keselamatan penolong sebelum menyentuh korban.', 'Always prioritize rescuer safety before touching the casualty.'),
          t('Gunakan sarung tangan medis atau pelindung jika ada kontak darah.', 'Wear medical gloves or protective barriers if blood contact is possible.'),
        ],
        dont: [
          t('Jangan panik dan jangan bertindak sendirian tanpa meminta bantuan.', 'Do not panic and do not act alone without calling for help.'),
        ],
      },
    ],
  },
  {
    id: 'kecelakaan-lalin',
    number: 2,
    icon: 'car-outline',
    title: t('Kecelakaan Lalu Lintas', 'Traffic Accidents'),
    badge: t('Trauma Fisik', 'Physical Trauma'),
    summary: t(
      'Mengamankan lokasi kejadian jalan raya dan mencegah cedera permanen pada tulang belakang korban.',
      'Securing the road scene and preventing permanent spinal injury to the casualty.'
    ),
    steps: [
      {
        title: t('2.1 Pengamanan TKP & Penanganan Cedera Tulang Belakang', '2.1 Scene Safety & Spinal Injury Care'),
        description: t(
          'Amankan lokasi dengan segitiga pengaman atau tanda bahaya agar tidak terjadi tabrakan beruntun. Matikan kunci kontak kendaraan yang terlibat kecelakaan.',
          'Secure the scene with warning triangles or hazard lights to prevent secondary collisions. Turn off vehicle ignitions.'
        ),
        do: [
          t('Pertahankan posisi leher dan kepala korban tetap lurus segaris dengan tubuh (fiksasi manual).', 'Keep the casualty head and neck aligned with the spine (manual stabilization).'),
          t('Tenangkan korban dan instruksikan untuk tidak menggerakkan leher.', 'Reassure the casualty and instruct them not to move their neck.'),
        ],
        dont: [
          t('JANGAN melepas helm korban motor kecuali jalan napasnya tersumbat total.', 'DO NOT remove a motorcyclist helmet unless the airway is completely blocked.'),
          t('JANGAN menarik atau memindahkan tubuh korban kecuali ada bahaya kebakaran atau ledakan mendesak.', 'DO NOT pull or move the casualty unless there is immediate fire or explosion danger.'),
        ],
      },
    ],
  },
  {
    id: 'luka-bakar',
    number: 3,
    icon: 'flame-outline',
    title: t('Luka Bakar (Derajat 1, 2, dan 3)', 'Burns (1st, 2nd, and 3rd Degree)'),
    badge: t('Termal & Kimia', 'Thermal & Chemical'),
    summary: t(
      'Penanganan pendinginan jaringan kulit secara tepat dan meluruskan mitos pengobatan rumahan berbahaya.',
      'Proper skin cooling treatment and debunking dangerous home-remedy myths.'
    ),
    steps: [
      {
        title: t('3.1 Penanganan Luka Bakar yang Tepat', '3.1 Proper Burn Care'),
        description: t(
          '• Derajat 1: Kulit kemerahan, nyeri, tidak melepuh (misal: terbakar matahari).\n• Derajat 2: Kulit melepuh, terbentuk gelembung berisi cairan, nyeri hebat.\n• Derajat 3: Kulit hangus kehitaman atau memutih pucat, merusak saraf sehingga kadang tidak terasa sakit.',
          '• 1st Degree: Red, painful skin without blisters (e.g., sunburn).\n• 2nd Degree: Blistered skin with fluid-filled bubbles and severe pain.\n• 3rd Degree: Charred black or pale white skin with nerve damage (may feel painless).'
        ),
        do: [
          t('Siram atau alirkan air bersih bersuhu normal (bukan air es) selama 15 - 20 menit.', 'Run cool, clean water (not ice water) over the burn for 15 - 20 minutes.'),
          t('Lepaskan cincin, jam tangan, atau pakaian ketat sebelum area membengkak.', 'Remove rings, watches, or tight clothing before swelling starts.'),
          t('Tutup luka secara longgar dengan kain kasa steril atau plastik wrap bersih.', 'Cover the burn loosely with sterile gauze or clean cling wrap.'),
        ],
        dont: [
          t('JANGAN oleskan pasta gigi, mentega, kecap, minyak goreng, atau tepung!', 'DO NOT apply toothpaste, butter, soy sauce, cooking oil, or flour!'),
          t('JANGAN memecahkan gelembung lepuhan luka karena akan membuka pintu infeksi bakteri.', 'DO NOT pop blisters as this opens the wound to bacterial infection.'),
        ],
      },
    ],
  },
  {
    id: 'cpr-jantung',
    number: 4,
    icon: 'heart-outline',
    title: t('Serangan Jantung & CPR (RJP)', 'Cardiac Arrest & CPR'),
    badge: t('Kritis Gawat Darurat', 'Critical Emergency'),
    summary: t(
      'Teknik Resusitasi Jantung Paru (RJP) untuk memompa sirkulasi oksigen ke otak pada korban henti jantung.',
      'Cardiopulmonary Resuscitation (CPR) to circulate oxygenated blood to the brain during cardiac arrest.'
    ),
    steps: [
      {
        title: t('4.1 Teknik Kompresi Dada (Hands-Only CPR)', '4.1 Chest Compression Technique (Hands-Only CPR)'),
        description: t(
          'Tempatkan tumit tangan Anda di tengah dada korban (setengah bawah tulang dada). Kunci jari tangan lainnya di atasnya. Posisikan bahu tegak lurus di atas dada korban dengan siku lurus.',
          'Place the heel of one hand at the center of the chest (lower half of the breastbone). Interlock the other hand on top, keeping shoulders directly over the chest and elbows straight.'
        ),
        do: [
          t('Tekan dada sedalam 5 - 6 cm dengan kecepatan 100 - 120 kali per menit (ritme lagu "Stayin\' Alive").', 'Push hard and fast: 5 - 6 cm deep at 100 - 120 compressions per minute ("Stayin\' Alive" beat).'),
          t('Biarkan dada mengembang sempurna (full recoil) setelah setiap kompresi.', 'Allow full chest recoil after each compression.'),
          t('Lakukan terus tanpa henti sampai tim medis datang atau korban menunjukkan tanda sadar.', 'Continue without interruption until medical help arrives or the person shows signs of life.'),
        ],
        dont: [
          t('Jangan membungkukkan lengan; gunakan berat tubuh bagian atas untuk menekan.', 'Do not bend your elbows; use your upper body weight to compress.'),
        ],
      },
    ],
  },
  {
    id: 'tersedak',
    number: 5,
    icon: 'body-outline',
    title: t('Tersedak (Heimlich Maneuver)', 'Choking (Heimlich Maneuver)'),
    badge: t('Obstruksi Napas', 'Airway Obstruction'),
    summary: t(
      'Tindakan cepat membebaskan sumbatan benda asing pada saluran pernapasan dewasa, anak, dan bayi.',
      'Rapid action to clear foreign-body airway obstructions in adults, children, and infants.'
    ),
    steps: [
      {
        title: t('5.1 Manuver Heimlich Dewasa & Anak', '5.1 Adult & Child Heimlich Maneuver'),
        description: t(
          'Jika korban memegang leher, tidak bisa bersuara, batuk, atau bernapas:\n1. Berdiri di belakang korban, lingkarkan lengan di pinggangnya.\n2. Kepalkan satu tangan, tempatkan di atas pusar dan di bawah tulang rusuk korban.\n3. Genggam kepalan tangan dengan tangan satunya, lalu lakukan hentakan cepat ke dalam dan ke atas.',
          'If the person clutches their throat and cannot speak, cough, or breathe:\n1. Stand behind them and wrap your arms around their waist.\n2. Make a fist and place it just above the navel, below the ribcage.\n3. Grasp your fist with the other hand and deliver quick inward-and-upward thrusts.'
        ),
        do: [
          t('Dorong korban untuk terus batuk sekuat tenaga jika ia masih bisa bersuara.', 'Encourage them to keep coughing forcefully if they can still make sounds.'),
          t('Untuk wanita hamil atau orang obesitas: lakukan hentakan di bagian tengah tulang dada (chest thrust).', 'For pregnant women or obese individuals: perform chest thrusts on the center of the breastbone.'),
        ],
        dont: [
          t('Jangan melakukan hentakan perut pada bayi di bawah 1 tahun (gunakan 5 pukulan punggung & 5 dorongan dada).', 'Never perform abdominal thrusts on infants under 1 year (use 5 back blows & 5 chest thrusts).'),
        ],
      },
    ],
  },
  {
    id: 'pendarahan',
    number: 6,
    icon: 'water-outline',
    title: t('Pendarahan Berat & Tourniquet', 'Severe Bleeding & Tourniquet'),
    badge: t('Trauma Sirkulasi', 'Circulatory Trauma'),
    summary: t(
      'Menghentikan pendarahan arteri yang berpotensi memicu syok hipovolemik fatal dalam hitungan menit.',
      'Stopping arterial bleeding that can trigger fatal hypovolemic shock within minutes.'
    ),
    steps: [
      {
        title: t('6.1 Tekan Langsung & Pemasangan Tourniquet', '6.1 Direct Pressure & Tourniquet Application'),
        description: t(
          'Pendarahan deras berwarna merah terang yang memancar menandakan luka arteri besar.',
          'Bright red, spurting heavy bleeding indicates major arterial injury.'
        ),
        do: [
          t('Tekan langsung luka (Direct Pressure) menggunakan kain bersih atau kasa steril dengan kuat tanpa ragu.', 'Apply firm Direct Pressure onto the wound using clean cloth or sterile gauze.'),
          t('Tinggikan (elevasi) anggota tubuh yang terluka di atas posisi jantung jika tidak ada patah tulang.', 'Elevate the injured limb above heart level if no fracture is suspected.'),
          t('Gunakan Tourniquet pada lengan/tungkai (5 cm di atas luka) jika tekanan langsung gagal menghentikan darah.', 'Apply a tourniquet on the limb (5 cm above the wound) if direct pressure fails.'),
          t('Catat jam pemasangan tourniquet di dahi korban atau kain balut.', 'Record the exact time of tourniquet application on the casualty or bandage.'),
        ],
        dont: [
          t('Jangan melepas kain kasa pertama yang basah oleh darah; tumpuk kain baru di atasnya.', 'Do not remove blood-soaked gauze; stack fresh gauze on top of it.'),
        ],
      },
    ],
  },
  {
    id: 'tenggelam',
    number: 7,
    icon: 'boat-outline',
    title: t('Tenggelam & Asfiksia Air', 'Drowning & Water Asphyxia'),
    badge: t('Bahaya Air', 'Water Hazard'),
    summary: t(
      'Prinsip penyelamatan di air tanpa membahayakan penolong dan pemulihan oksigen paru-paru.',
      'Water rescue principles without endangering the rescuer, plus restoring lung oxygenation.'
    ),
    steps: [
      {
        title: t('7.1 Prinsip Reach, Throw, Row, Go', '7.1 Reach, Throw, Row, Go Principle'),
        description: t(
          'Utamakan menyelamatkan korban dari darat:\n1. Reach: Ulurkan galah, cabang kayu, atau tali.\n2. Throw: Lempar pelampung atau jeriken kosong bertali.\n3. Row: Gunakan perahu mendekati korban.\n4. Go: Berenang HANYA jika Anda perenang terlatih berpelampung.',
          'Prioritize rescuing from shore:\n1. Reach: Extend a pole, branch, or rope.\n2. Throw: Toss a lifebuoy or tied empty container.\n3. Row: Approach using a boat.\n4. Go: Swim ONLY if you are a trained swimmer with flotation gear.'
        ),
        do: [
          t('Segera lakukan 5 kali bantuan napas buatan penyelamat begitu korban diangkat ke darat, diikuti CPR jika tidak ada napas.', 'Deliver 5 initial rescue breaths once ashore, followed by CPR if breathing is absent.'),
          t('Ganti pakaian basah dengan selimut kering untuk mencegah hipotermia.', 'Replace wet clothes with dry blankets to prevent hypothermia.'),
        ],
        dont: [
          t('Jangan mencoba membuang air dari perut korban dengan membalik badannya karena bisa memicu muntah masuk paru-paru.', 'Do not try to drain stomach water by turning the casualty upside down; it risks aspiration.'),
        ],
      },
    ],
  },
  {
    id: 'bencana-alam',
    number: 8,
    icon: 'earth-outline',
    title: t('Bencana Alam (Gempa, Banjir, Tsunami)', 'Natural Disasters (Earthquake, Flood, Tsunami)'),
    badge: t('Mitigasi Bencana', 'Disaster Mitigation'),
    summary: t(
      'Tindakan penyelamatan diri mandiri saat terjadi goncangan gempa bumi, banjir bandang, dan ancaman tsunami.',
      'Self-rescue actions during earthquakes, flash floods, and tsunami threats.'
    ),
    steps: [
      {
        title: t('8.1 Protokol Keselamatan Gempa & Tsunami', '8.1 Earthquake & Tsunami Safety Protocol'),
        description: t(
          '• Gempa Bumi: DROP, COVER, HOLD ON! (Merunduk, Berlindung di bawah meja kokoh, dan Berpegangan). Jauhi kaca jendela dan lemari tinggi.\n• Tsunami (Hukum 20-20-20): Jika gempa berlangsung selama 20 detik atau lebih, Anda memiliki waktu 20 menit untuk segera lari ke tempat dengan ketinggian minimal 20 meter.',
          '• Earthquake: DROP, COVER, HOLD ON! Stay away from glass windows and tall cabinets.\n• Tsunami (20-20-20 Rule): If shaking lasts 20+ seconds, you have ~20 minutes to evacuate to at least 20 meters elevation.'
        ),
        do: [
          t('Matikan saklar listrik utama dan kompor gas sebelum keluar ruangan.', 'Turn off main electricity breakers and gas stoves before evacuating.'),
          t('Gunakan tangga darurat, jangan pernah menggunakan lift saat bencana gempa/kebakaran.', 'Use emergency stairs; never use elevators during earthquakes or fires.'),
        ],
        dont: [
          t('Jangan menunggu sirine resmi jika merasakan gempa kuat di tepi pantai.', 'Do not wait for official sirens if you feel strong coastal shaking.'),
        ],
      },
    ],
  },
  {
    id: 'evakuasi-shelter',
    number: 9,
    icon: 'home-outline',
    title: t('Evakuasi & Tempat Pengungsian', 'Evacuation & Emergency Shelters'),
    badge: t('Logistik Posko', 'Post Logistics'),
    summary: t(
      'Teknik mobilisasi korban selamat, pemilahan darurat (triage), dan higienitas sanitasi posko bencana.',
      'Survivor transport techniques, emergency triage, and shelter hygiene.'
    ),
    steps: [
      {
        title: t('9.1 Teknik Membopong Korban & Tandu Darurat', '9.1 Casualty Carry & Improvised Stretcher'),
        description: t(
          'Tandu darurat dapat dibuat menggunakan dua bilah bambu kokoh dan selimut tebal atau dua buah kemeja lengan panjang yang dibalik.',
          'An improvised stretcher can be made using two sturdy bamboo poles and a thick blanket or two inverted long-sleeve shirts.'
        ),
        do: [
          t('Gunakan metode tarikan selimut (blanket drag) jika harus memindahkan korban sendirian di lorong sempit.', 'Use a blanket drag if moving a casualty alone through narrow corridors.'),
          t('Pastikan air minum di shelter dimasak mendidih untuk mencegah wabah kolera dan diare.', 'Ensure drinking water in shelters is boiled to prevent cholera and diarrhea outbreaks.'),
        ],
      },
    ],
  },
  {
    id: 'kontak-darurat',
    number: 10,
    icon: 'call-outline',
    title: t('Kontak Darurat Resmi Indonesia', 'Official Indonesian Emergency Contacts'),
    badge: t('Hotline Nasional', 'National Hotline'),
    summary: t(
      'Daftar nomor kontak instansi resmi pemerintah untuk koordinasi penyelamatan cepat bebas pulsa.',
      'Toll-free official government emergency hotlines for rapid rescue coordination.'
    ),
    steps: [
      {
        title: t('10.1 Nomor Penting Bebas Pulsa', '10.1 Toll-Free Priority Numbers'),
        description: t(
          'Semua nomor darurat di bawah ini dapat dihubungi melalui ponsel meskipun tanpa pulsa seluler.',
          'All emergency numbers below can be dialed from mobile phones even with zero airtime credit.'
        ),
        do: [
          t('Sampaikan lokasi patokan dengan jelas saat menghubungi operator.', 'State clear location landmarks when speaking to the operator.'),
          t('Tetap di sambungan telepon sampai operator mengizinkan Anda menutup panggilan.', 'Stay on the line until the operator tells you it is safe to hang up.'),
        ],
      },
    ],
  },
];

export default function FirstAidGuideScreen() {
  const { t } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedSection, setExpandedSection] = useState<string | null>('prinsip-dasar');
  const [isHtModalOpen, setHtModalOpen] = useState(false);
  const [isSosModalOpen, setSosModalOpen] = useState(false);

  const emergencyNumbers = getEmergencyNumbers(t);
  const firstAidData = getFirstAidData(t);
  const filteredSections = firstAidData.filter((sec) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      sec.title.toLowerCase().includes(q) ||
      sec.summary.toLowerCase().includes(q) ||
      sec.steps.some(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q) ||
          s.do?.some((d) => d.toLowerCase().includes(q)) ||
          s.dont?.some((d) => d.toLowerCase().includes(q))
      )
    );
  });

  const toggleSection = (id: string) => {
    setExpandedSection((prev) => (prev === id ? null : id));
  };

  const handleCall = (number: string) => {
    Linking.openURL(`tel:${number}`).catch((err) => {
      console.warn('Gagal memanggil nomor darurat:', err);
    });
  };

  return (
    <View style={styles.container}>
      {/* Header Bar */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => router.back()}
          accessibilityLabel={t('common.back')}
        >
          <Ionicons name="arrow-back" size={22} color={coffee.text} />
        </TouchableOpacity>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle}>🚨 {t('guides.firstAidTitle')}</Text>
          <Text style={styles.headerSubtitle}>
            {t('Prosedur Medis Pertama & Penyelamatan Nyawa', 'Primary Medical & Life-Saving Procedures')}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.sosButton}
          onPress={() => setSosModalOpen(true)}
          accessibilityLabel={t('Mode Darurat & SOS HT', 'Emergency Mode & HT SOS')}
        >
          <Ionicons name="warning" size={16} color="#FFF" />
          <Text style={styles.sosButtonText}>🚨 SOS</Text>
        </TouchableOpacity>
      </View>

      {/* Emergency Hotlines Horizontal Bar */}
      <View style={styles.hotlinesContainer}>
        <Text style={styles.hotlinesLabel}>
          {t('PANGGILAN CEPAT DARURAT (BEBAS PULSA):', 'EMERGENCY SPEED DIAL (TOLL-FREE):')}
        </Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hotlinesScroll}>
          {emergencyNumbers.map((item) => (
            <TouchableOpacity
              key={item.number}
              style={[styles.hotlinePill, { borderColor: item.color }]}
              onPress={() => handleCall(item.number)}
              activeOpacity={0.7}
            >
              <Ionicons name={item.icon as any} size={14} color={item.color} />
              <Text style={styles.hotlineNum}>{item.number}</Text>
              <Text style={styles.hotlineName} numberOfLines={1}>{item.name}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* Search Input */}
      <View style={styles.searchWrap}>
        <Ionicons name="search" size={18} color={coffee.muted} style={{ marginLeft: 12 }} />
        <TextInput
          style={styles.searchInput}
          placeholder={t(
            'Cari cedera atau panduan (misal: CPR, luka bakar, pendarahan, gempa)...',
            'Search injury or guide (e.g. CPR, burns, bleeding, earthquake)...'
          )}
          placeholderTextColor={coffee.muted}
          value={searchQuery}
          onChangeText={setSearchQuery}
        />
        {searchQuery.length > 0 && (
          <TouchableOpacity onPress={() => setSearchQuery('')} style={{ padding: 8 }}>
            <Ionicons name="close-circle" size={16} color={coffee.secondary} />
          </TouchableOpacity>
        )}
      </View>

      <ScrollView style={styles.scrollArea} contentContainerStyle={styles.scrollContent}>
        {/* DRSABCD Banner Card */}
        <View style={styles.drsabcdCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={styles.crossIconWrap}>
              <FontAwesome5 name="plus" size={18} color="#FFF" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.drsabcdTitle}>
                {t('Ingat Rumus Utama: DRSABCD', 'Remember the Core Protocol: DRSABCD')}
              </Text>
              <Text style={styles.drsabcdDesc}>
                Danger → Response → Send Help → Airway → Breathing → CPR → Defibrillation
              </Text>
            </View>
          </View>
        </View>

        {/* 10 Modules List */}
        {filteredSections.map((sec) => {
          const isExpanded = expandedSection === sec.id;
          return (
            <View key={sec.id} style={styles.sectionCard}>
              <TouchableOpacity
                style={styles.sectionHeader}
                onPress={() => toggleSection(sec.id)}
                activeOpacity={0.8}
              >
                <View style={styles.sectionNumBadge}>
                  <Text style={styles.sectionNumText}>{sec.number}</Text>
                </View>

                <View style={{ flex: 1, paddingRight: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                    <Text style={styles.sectionTitle}>{sec.title}</Text>
                    {sec.badge && (
                      <View style={styles.tagBadge}>
                        <Text style={styles.tagBadgeText}>{sec.badge}</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.sectionSummary} numberOfLines={isExpanded ? undefined : 2}>
                    {sec.summary}
                  </Text>
                </View>

                <Ionicons
                  name={isExpanded ? 'chevron-up' : 'chevron-down'}
                  size={20}
                  color={coffee.accent}
                />
              </TouchableOpacity>

              {isExpanded && (
                <View style={styles.stepsList}>
                  {sec.steps.map((step, idx) => (
                    <View key={idx} style={styles.stepCard}>
                      <Text style={styles.stepTitle}>{step.title}</Text>
                      <Text style={styles.stepDesc}>{step.description}</Text>

                      {step.do && step.do.length > 0 && (
                        <View style={styles.doBox}>
                          <Text style={styles.boxHeaderDo}>{t('✅ YANG HARUS DILAKUKAN:', '✅ DO:')}</Text>
                          {step.do.map((item, dIdx) => (
                            <View key={dIdx} style={{ flexDirection: 'row', gap: 6, marginBottom: 3 }}>
                              <Text style={{ color: '#4ade80', fontSize: 11 }}>•</Text>
                              <Text style={styles.doText}>{item}</Text>
                            </View>
                          ))}
                        </View>
                      )}

                      {step.dont && step.dont.length > 0 && (
                        <View style={styles.dontBox}>
                          <Text style={styles.boxHeaderDont}>{t('❌ JANGAN DILAKUKAN:', '❌ DO NOT:')}</Text>
                          {step.dont.map((item, dnIdx) => (
                            <View key={dnIdx} style={{ flexDirection: 'row', gap: 6, marginBottom: 3 }}>
                              <Text style={{ color: '#f87171', fontSize: 11 }}>•</Text>
                              <Text style={styles.dontText}>{item}</Text>
                            </View>
                          ))}
                        </View>
                      )}
                    </View>
                  ))}
                </View>
              )}
            </View>
          );
        })}

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Quick Radio HT Modal integration */}
      <BluetoothHTModal visible={isHtModalOpen} onClose={() => setHtModalOpen(false)} />

      {/* Emergency Mode SOS Modal */}
      <EmergencySOSModal
        visible={isSosModalOpen}
        onClose={() => setSosModalOpen(false)}
        onOpenHT={() => setHtModalOpen(true)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#140806',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#2f1510',
    backgroundColor: '#200c09',
  },
  backButton: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: '#2f1510',
  },
  headerTitleWrap: {
    flex: 1,
    marginLeft: 12,
  },
  headerTitle: {
    color: coffee.text,
    fontSize: 15,
    fontWeight: '800',
  },
  headerSubtitle: {
    color: coffee.secondary,
    fontSize: 11,
  },
  sosButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#dc2626',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  sosButtonText: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '800',
  },
  hotlinesContainer: {
    backgroundColor: '#1b0d0a',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#2b130e',
  },
  hotlinesLabel: {
    color: '#f87171',
    fontSize: 9,
    fontWeight: '800',
    paddingHorizontal: 16,
    marginBottom: 6,
    letterSpacing: 0.5,
  },
  hotlinesScroll: {
    paddingHorizontal: 16,
    gap: 8,
  },
  hotlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#26120e',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  hotlineNum: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '800',
  },
  hotlineName: {
    color: coffee.muted,
    fontSize: 10,
    maxWidth: 130,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1e0e0a',
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#381a13',
  },
  searchInput: {
    flex: 1,
    color: coffee.text,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12,
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  drsabcdCard: {
    backgroundColor: '#28100b',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#4d1e15',
    padding: 12,
    marginVertical: 10,
  },
  crossIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#dc2626',
    justifyContent: 'center',
    alignItems: 'center',
  },
  drsabcdTitle: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 2,
  },
  drsabcdDesc: {
    color: '#fca5a5',
    fontSize: 11,
    lineHeight: 15,
  },
  sectionCard: {
    backgroundColor: '#1b0c09',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#341611',
    marginBottom: 10,
    overflow: 'hidden',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
  },
  sectionNumBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
    borderWidth: 1,
    borderColor: '#ef4444',
  },
  sectionNumText: {
    color: '#ef4444',
    fontSize: 12,
    fontWeight: '800',
  },
  sectionTitle: {
    color: coffee.text,
    fontSize: 13,
    fontWeight: '700',
  },
  tagBadge: {
    backgroundColor: '#331510',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  tagBadgeText: {
    color: '#f87171',
    fontSize: 9,
    fontWeight: '600',
  },
  sectionSummary: {
    color: coffee.muted,
    fontSize: 11,
    lineHeight: 15,
    marginTop: 2,
  },
  stepsList: {
    paddingHorizontal: 12,
    paddingBottom: 12,
    borderTopWidth: 1,
    borderTopColor: '#2b120c',
    paddingTop: 10,
    gap: 10,
  },
  stepCard: {
    backgroundColor: '#140806',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2f140e',
  },
  stepTitle: {
    color: '#fca5a5',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 4,
  },
  stepDesc: {
    color: coffee.text,
    fontSize: 11,
    lineHeight: 16,
  },
  doBox: {
    backgroundColor: 'rgba(34, 197, 94, 0.08)',
    borderLeftWidth: 3,
    borderLeftColor: '#22c55e',
    padding: 8,
    borderRadius: 4,
    marginTop: 8,
  },
  boxHeaderDo: {
    color: '#4ade80',
    fontSize: 10,
    fontWeight: '800',
    marginBottom: 4,
  },
  doText: {
    color: '#bbf7d0',
    fontSize: 10,
    flex: 1,
    lineHeight: 14,
  },
  dontBox: {
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
    borderLeftWidth: 3,
    borderLeftColor: '#ef4444',
    padding: 8,
    borderRadius: 4,
    marginTop: 6,
  },
  boxHeaderDont: {
    color: '#f87171',
    fontSize: 10,
    fontWeight: '800',
    marginBottom: 4,
  },
  dontText: {
    color: '#fecaca',
    fontSize: 10,
    flex: 1,
    lineHeight: 14,
  },
});
