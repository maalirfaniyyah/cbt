// Bahasa bank soal: id (Indonesia), en (English), ar (Arab, kanan-ke-kiri).
// Otomatis dari nama mapel (Inggris → en, Arab → ar), bisa diganti di form bank soal.
// Dipakai editor soal, pratinjau, template Excel, dan nanti tampilan ujian siswa.
(() => {
  const NAMA = { id: "Indonesia", en: "English", ar: "العربية" };

  const T = {
    id: {
      tipe: { pg: "Pilihan Ganda", pg_kompleks: "PG Kompleks", benar_salah: "Benar / Salah", menjodohkan: "Menjodohkan", isian: "Isian Singkat", essay: "Uraian / Essay" },
      // perintah per jenis soal (tampil ke siswa)
      perintah: {
        pg: "Pilihlah satu jawaban yang paling tepat.",
        pg_kompleks: "Pilihlah semua jawaban yang benar (bisa lebih dari satu).",
        benar_salah: "Tentukan apakah pernyataan berikut Benar atau Salah.",
        menjodohkan: "Pasangkan setiap pernyataan dengan jawaban yang tepat.",
        isian: "Isilah dengan jawaban singkat yang tepat.",
        essay: "Jawablah pertanyaan berikut dengan jelas."
      },
      benar: "Benar", salah: "Salah",
      soal: "Soal", pertanyaan: "Pertanyaan", opsi: "Pilihan jawaban", pernyataan: "Pernyataan",
      kiri: "Pernyataan", kanan: "Jawaban", pasangan: "Pasangan", jawabanBenar: "Jawaban yang benar",
      pedoman: "Kunci / pedoman penilaian", jawabanmu: "Jawaban Anda",
      sebelumnya: "Sebelumnya", berikutnya: "Berikutnya", selesai: "Selesai", ragu: "Ragu-ragu"
    },
    en: {
      tipe: { pg: "Multiple Choice", pg_kompleks: "Multiple Answers", benar_salah: "True / False", menjodohkan: "Matching", isian: "Short Answer", essay: "Essay" },
      perintah: {
        pg: "Choose the best answer.",
        pg_kompleks: "Choose all the correct answers (more than one).",
        benar_salah: "Is the following statement True or False?",
        menjodohkan: "Match each statement with the correct answer.",
        isian: "Fill in the blank with the correct short answer.",
        essay: "Answer the following question clearly."
      },
      benar: "True", salah: "False",
      soal: "Question", pertanyaan: "Question", opsi: "Answer options", pernyataan: "Statements",
      kiri: "Statements", kanan: "Answers", pasangan: "Pair", jawabanBenar: "Correct answer(s)",
      pedoman: "Answer key / scoring guide", jawabanmu: "Your answer",
      sebelumnya: "Previous", berikutnya: "Next", selesai: "Finish", ragu: "Not sure"
    },
    ar: {
      tipe: { pg: "اختيار من متعدد", pg_kompleks: "اختيار متعدد الإجابات", benar_salah: "صح / خطأ", menjodohkan: "المطابقة", isian: "إجابة قصيرة", essay: "سؤال مقالي" },
      perintah: {
        pg: "اختر الإجابة الصحيحة.",
        pg_kompleks: "اختر جميع الإجابات الصحيحة (أكثر من إجابة).",
        benar_salah: "هل العبارة الآتية صحيحة أم خاطئة؟",
        menjodohkan: "صِل كل عبارة بالإجابة المناسبة.",
        isian: "اكتب الإجابة القصيرة الصحيحة.",
        essay: "أجب عن السؤال الآتي بوضوح."
      },
      benar: "صح", salah: "خطأ",
      soal: "السؤال", pertanyaan: "السؤال", opsi: "الخيارات", pernyataan: "العبارات",
      kiri: "العبارات", kanan: "الإجابات", pasangan: "الزوج", jawabanBenar: "الإجابة الصحيحة",
      pedoman: "مفتاح الإجابة / دليل التصحيح", jawabanmu: "إجابتك",
      sebelumnya: "السابق", berikutnya: "التالي", selesai: "إنهاء", ragu: "غير متأكد"
    }
  };

  // tebak bahasa dari nama mapel
  function dariMapel(nama) {
    const s = String(nama || "").toLowerCase();
    if (/inggris|english/.test(s)) return "en";
    if (/arab/.test(s)) return "ar";
    return "id";
  }

  const kode = (b) => (T[b] ? b : "id");
  const t = (b) => T[kode(b)];
  const rtl = (b) => kode(b) === "ar";

  window.CBT_LANG = { NAMA, T, t, dariMapel, rtl, kode };
})();
