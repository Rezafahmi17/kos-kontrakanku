// Skrip untuk memperkaya data demo dengan foto HD arsitektur & ragam properti
require('dotenv').config();
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

(async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'simkos',
    multipleStatements: true,
  });

  console.log('Menghubungkan ke database...');

  // Pastikan user demo ada
  const hash = (p) => bcrypt.hashSync(p, 10);
  const [tenants] = await conn.query("SELECT id FROM users WHERE email='tenan@simkos.com'");
  let tenantId;
  if (!tenants.length) {
    const [ins] = await conn.query(
      "INSERT INTO users (name,email,password,phone,role,status) VALUES ('Bu Sari (Tenan Demo)','tenan@simkos.com',?,'081234567890','tenant','active')",
      [hash('tenan123')]
    );
    tenantId = ins.insertId;
  } else {
    tenantId = tenants[0].id;
  }

  // Customer demo
  const [custs] = await conn.query("SELECT id FROM users WHERE email='customer@simkos.com'");
  let customerId;
  if (!custs.length) {
    const [ins] = await conn.query(
      "INSERT INTO users (name,email,password,phone,role,status) VALUES ('Budi Customer','customer@simkos.com',?,'081298765432','customer','active')",
      [hash('customer123')]
    );
    customerId = ins.insertId;
  } else {
    customerId = custs[0].id;
  }

  // Bersihkan data demo lama jika ada
  await conn.query('DELETE FROM properties WHERE tenant_id=?', [tenantId]);

  const props = [
    {
      name: 'Kos Melati Putri Eksklusif',
      type: 'kos',
      description: 'Kos putri eksklusif dengan suasana asri, bersih, dan tenang. Hanya 5 menit dari kampus ternama. Dilengkapi keamanan 24 jam dengan akses finger-print/kartu, lingkungan ramah dan sangat kondusif untuk belajar maupun istirahat.',
      address: 'Jl. Melati No. 12, Sukun',
      city: 'Malang',
      latitude: -7.9797,
      longitude: 112.6304,
      whatsapp: '6281234567890',
      rules: 'Khusus mahasiswi / karyawati baik-baik. Batas berkunjung pukul 22.00 WIB. Dilarang merokok di dalam kamar. Tamu pria hanya diizinkan di ruang tamu bersama.',
      photos: [
        'https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?auto=format&fit=crop&w=900&q=80',
        'https://images.unsplash.com/photo-1598928506311-c55ded91a20c?auto=format&fit=crop&w=900&q=80',
        'https://images.unsplash.com/photo-1584622650111-993a426fbf0a?auto=format&fit=crop&w=900&q=80',
      ],
      facilities: ['WiFi Fiber 100 Mbps', 'AC Daikin Silent', 'Kamar Mandi Dalam & Water Heater', 'Springbed Comforta', 'Meja Belajar & Lemari Pakaian', 'Dapur Bersama Lengkap', 'Parkir Motor Luas & Tertutup', 'CCTV 24 Jam'],
      rooms: [
        { name: 'Kamar Mawar 101', price: 1200000, size: '3.5 x 4 m', desc: 'Lantai 1, jendela menghadap taman' },
        { name: 'Kamar Mawar 102', price: 1200000, size: '3.5 x 4 m', desc: 'Lantai 1, dekat area santai' },
        { name: 'Kamar VIP Melati 201', price: 1500000, size: '4 x 4.5 m', desc: 'Lantai 2, balkon pribadi & kulkas mini' }
      ],
      reviews: [
        { rating: 5, comment: 'Sangat nyaman dan aman! Dekat banget ke kampus, wifi stabil buat nugas malam-malam.' }
      ]
    },
    {
      name: 'Kontrakan Griya Asri Harmoni',
      type: 'kontrakan',
      description: 'Rumah kontrakan modern minimalis siap huni. Berada di dalam perumahan berpagar dengan one-gate system. Cocok untuk keluarga muda atau eksekutif yang menginginkan privasi dan kenyamanan hunian mandiri.',
      address: 'Jl. Raya Asri Blok C No. 5',
      city: 'Malang',
      latitude: -7.9666,
      longitude: 112.6326,
      whatsapp: '6281234567890',
      rules: 'Maksimal 5 orang penghuni. Wajib menjaga kerukunan antar tetangga. Pembayaran listrik dan air bulanan ditanggung mandiri oleh penyewa.',
      photos: [
        'https://images.unsplash.com/photo-1568605117036-5fe5e7bab0b7?auto=format&fit=crop&w=900&q=80',
        'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=900&q=80',
        'https://images.unsplash.com/photo-1556911220-e15b29be8c8f?auto=format&fit=crop&w=900&q=80',
      ],
      facilities: ['2 Kamar Tidur Luas', 'Carport Mobil Kanopi', 'Ruang Tamu & Ruang Keluarga', 'Dapur Meja Granit', 'Listrik PLN 2200W', 'Air PDAM & Tandon', 'Akses Jalan Mobil 2 Arah', 'Security Perumahan 24 Jam'],
      rooms: [
        { name: 'Unit Rumah Blok C5 (Lengkap)', price: 2500000, size: 'LT 90m² / LB 60m²', desc: '2 Kamar Tidur, 1 Kamar Mandi, Dapur, Carport' }
      ],
      reviews: [
        { rating: 5, comment: 'Rumahnya bersih, lingkungan tetangga ramah, air sangat lancar. Pemilik juga sangat responsif saat dihubungi.' }
      ]
    },
    {
      name: 'Kos Eksekutif Urban Stay',
      type: 'kos',
      description: 'Hunian kos modern bernuansa hotel dengan konsep industrial minimalist. Dilengkapi fasilitas penunjang WFH lengkap, kafe komunal di lantai dasar, dan rooftop view kota yang menakjubkan.',
      address: 'Jl. Raya Darmo Indah No. 45',
      city: 'Surabaya',
      latitude: -7.2891,
      longitude: 112.7344,
      whatsapp: '6281234567890',
      rules: 'Bebas jam malam dengan smart access card. Menjaga kebersihan area komunal. Tamu wajib melapor ke petugas resepsionis.',
      photos: [
        'https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?auto=format&fit=crop&w=900&q=80',
        'https://images.unsplash.com/photo-1586023492125-27b2c045efd7?auto=format&fit=crop&w=900&q=80',
        'https://images.unsplash.com/photo-1507652313519-d4e9174996dd?auto=format&fit=crop&w=900&q=80',
      ],
      facilities: ['WiFi Super Cepat 150 Mbps', 'Smart TV Android', 'AC Inverter', 'Water Heater Ariston', 'Meja Kerja Ergonomis', 'Layanan Pembersihan Kamar Mingguan', 'Rooftop Lounge', 'Parkir Mobil & Motor'],
      rooms: [
        { name: 'Studio Suite 201', price: 2100000, size: '4 x 5 m', desc: 'Springbed Queen Size, Smart TV 32 Inch, Meja Kerja' },
        { name: 'Studio Suite 202', price: 2100000, size: '4 x 5 m', desc: 'Springbed Queen Size, City View' }
      ],
      reviews: [
        { rating: 5, comment: 'Tempat paling nyaman buat kerja remote! Internet kencang, kasur hotel, rooftop-nya juara.' }
      ]
    },
    {
      name: 'Kontrakan Minimalis Asri Lavender',
      type: 'kontrakan',
      description: 'Kontrakan asri dengan halaman hijau luas di kawasan sejuk Kaliurang. Sangat cocok bagi mahasiswa pascasarjana, keluarga, atau pekerja yang menginginkan ketenangan dari hiruk pikuk kota.',
      address: 'Jl. Kaliurang KM 9, Sleman',
      city: 'Yogyakarta',
      latitude: -7.7123,
      longitude: 110.4056,
      whatsapp: '6281234567890',
      rules: 'Menjaga ketenangan lingkungan perdesaan yang damai. Dilarang mengadakan pesta berisik.',
      photos: [
        'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=900&q=80',
        'https://images.unsplash.com/photo-1600565193348-f74bd3c7ccdf?auto=format&fit=crop&w=900&q=80',
      ],
      facilities: ['3 Kamar Tidur', '2 Kamar Mandi', 'Taman Depan & Belakang', 'Dapur Terbuka Modern', 'Carport 2 Mobil', 'Udara Sejuk Alami', 'Akses Jalan Mobil Lebar'],
      rooms: [
        { name: 'Rumah Lavender Kaliurang', price: 3200000, size: 'LT 120m² / LB 85m²', desc: '3 Kamar Tidur, 2 Kamar Mandi, Halaman Rumput' }
      ],
      reviews: [
        { rating: 5, comment: 'Halamannya luas banget, udara sejuk khas Kaliurang, rumah bersih terawat.' }
      ]
    },
    {
      name: 'Kos Putra Kampus Hemat',
      type: 'kos',
      description: 'Kos putra ekonomis dan strategis tepat di depan gerbang kampus. Fasilitas lengkap tanpa biaya tambahan, bebas jam malam, cocok untuk mahasiswa yang mengutamakan efisiensi biaya dan kemudahan mobilitas.',
      address: 'Jl. Bendungan Sigura-gura No. 18',
      city: 'Malang',
      latitude: -7.9545,
      longitude: 112.6123,
      whatsapp: '6281234567890',
      rules: 'Khusus mahasiswa / pekerja putra. Dilarang membawa minuman keras / narkoba. Menjaga kebersihan bersama.',
      photos: [
        'https://images.unsplash.com/photo-1540518614846-7ede433c4ef7?auto=format&fit=crop&w=900&q=80',
        'https://images.unsplash.com/photo-1595526114035-0d45ed16cfbf?auto=format&fit=crop&w=900&q=80',
      ],
      facilities: ['WiFi Gratis 24 Jam', 'Kasur Busa Tebal', 'Lemari & Meja Belajar', 'Kamar Mandi Bersih', 'Dapur Bersama Gas Gratis', 'Parkir Motor Luas & Terkunci'],
      rooms: [
        { name: 'Kamar Sigura 1', price: 750000, size: '3 x 3 m', desc: 'Lantai 1, sirkulasi udara baik' },
        { name: 'Kamar Sigura 2', price: 750000, size: '3 x 3 m', desc: 'Lantai 2, tenang & tidak bising' }
      ],
      reviews: [
        { rating: 5, comment: 'Harganya sangat bersahabat buat kantong mahasiswa, jalan kaki ke kampus cuma 3 menit!' }
      ]
    }
  ];

  for (const item of props) {
    const [ins] = await conn.query(
      'INSERT INTO properties (tenant_id,name,type,description,address,city,latitude,longitude,whatsapp,rules) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [tenantId, item.name, item.type, item.description, item.address, item.city, item.latitude, item.longitude, item.whatsapp, item.rules]
    );
    const pid = ins.insertId;

    for (const ph of item.photos) {
      await conn.query('INSERT INTO property_photos (property_id,path) VALUES (?,?)', [pid, ph]);
    }
    for (const fc of item.facilities) {
      await conn.query('INSERT INTO property_facilities (property_id,name) VALUES (?,?)', [pid, fc]);
    }
    for (const rm of item.rooms) {
      await conn.query('INSERT INTO rooms (property_id,name,price,size,description) VALUES (?,?,?,?,?)', [pid, rm.name, rm.price, rm.size, rm.desc]);
    }
    for (const rv of item.reviews) {
      await conn.query('INSERT INTO reviews (property_id,customer_id,rating,comment) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE rating=VALUES(rating)', [pid, customerId, rv.rating, rv.comment]);
    }
  }

  console.log('Berhasil memperkaya data demo properti dengan foto HD!');
  await conn.end();
  process.exit(0);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
