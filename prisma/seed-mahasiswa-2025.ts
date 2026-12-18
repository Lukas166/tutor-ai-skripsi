import { auth } from "../src/lib/auth";
import prisma from "../src/lib/prisma";

// Urutan setiap baris mengikuti daftar NPM, nama, dan email yang diberikan.
const students = [
  ["140810250078", "Muhamad Irsyad Azharul Haq", "muhamad25060@mail.unpad.ac.id"],
  ["140810250063", "Djeremy Rieldy Marchiano Panjaitan", "djeremy25001@mail.unpad.ac.id"],
  ["140810250090", "Razan Ibrahim Nabil", "razan25003@mail.unpad.ac.id"],
  ["140810250102", "Ghiyats Khoirul Mala", "ghiyats25001@mail.unpad.ac.id"],
  ["140810250009", "Rasya Islami Akbar", "rasya25001@mail.unpad.ac.id"],
  ["140810250039", "Tubagus Maula Rafaa Al-ilmi", "mralilmi@gmail.com"],
  ["140810250060", "Rakhi Nathan Bertantra", "rakhi25001@mail.unpad.ac.id"],
  ["140810250092", "Naomi Bennita Eunice Leksauly Marpaung", "naomi25003@mail.unpad.ac.id"],
  ["140810250008", "Shafira Nailah Afifah", "Shafira25001@mail.unpad.ac.id"],
  ["140810250095", "M Rangga Tri Utama Abdillah", "rangga25009@mail.unpad.ac.id"],
  ["140810250011", "Fayha Najla Rahman", "fayha25002@mail.co.id"],
  ["140810250061", "Nala Ahmad Rayyan Saragih", "nala25002@mail.unpad.ac.id"],
  ["140810250033", "farrel eshan makara harahap", "farrel25017@mail.unpad.ac.id"],
  ["140810250044", "Azahwa Ezarmei Narita", "azahwa25001@mail.unpad.ac.id"],
  ["140810250035", "Nadhir Rasyad Fikri Putra", "Nadhir25001@mail.unpad.ac.id"],
  ["140810250062", "Theresia Monica E. S.", "theresia25003@mail.unpad.ac.id"],
  ["140810250052", "Baby Rachma Aisyah", "baby25001@mail.unpad.ac.id"],
  ["140810250010", "Renata Pratiwi", "renata25002@mail.unpad.ac.id"],
  ["140810250031", "Pasha Shahzada Adria", "pasha25002@mail.unpad.ac.id"],
  ["140810250013", "Nafarrel Rashya Tanusaputra", "nafarrel25001@mail.unpad.ac.id"],
  ["140810250079", "Kian Islam Susanto", "kian25001@mail.unpad.ac.id"],
  ["140810250023", "Kayla Hessa Ferdinan", "kayla25055@mail.unpad.ac.id"],
  ["140810250057", "Daffa Salmanaufal Adhyasta", "daffa25008@mail.unpad.ac.id"],
  ["140810250019", "Sherin Agustina Ikhlas", "sherin25001@mail.unpad.ac.id"],
  ["140810250048", "Ligar Alfath Rizqi", "ligar25001@unpad.ac.id"],
  ["140810250021", "Muhammad Fikri Rabbani", "fikrirabbani290@gmail.com"],
  ["140818250037", "Dzaky Mahfuzh Fahmi", "dzaky25004@mail.unpad.ac.id"],
  ["140810250096", "Faris Muhammad Rabbani", "faris25004@mail.unpad.ac.id"],
  ["140810250045", "Daniel Chang", "daniel25001@mail.unpad.ac.id"],
  ["140810250014", "Muhammad Yunus Habiby", "muhammad25051@mail.unpad.ac.id"],
  ["140810250017", "Jasmine Salsabilla", "jasmine25004@mail.unpad.ac.id"],
  ["140810250020", "Mochammad Mufid Mukhlis", "mochammad25002@mail.unpad.ac.id"],
  ["140810250056", "Khaled Meshaal Ahmadinejad Mujaddid Thariq Mardova Fadhilah", "mardova25001@mail.unpad.ac.id"],
] as const;

async function main() {
  const emails = students.map(([, , email]) => email.toLowerCase());
  const npms = students.map(([npm]) => npm);
  if (new Set(emails).size !== students.length || new Set(npms).size !== students.length) {
    throw new Error("Daftar seed memiliki email atau NPM duplikat.");
  }

  const existing = await prisma.user.findMany({
    where: { OR: [{ email: { in: emails, mode: "insensitive" } }, { npm: { in: npms } }] },
    select: { email: true, npm: true },
  });
  for (const user of existing) {
    const match = students.find(([npm, , email]) =>
      npm === user.npm || email.toLowerCase() === user.email.toLowerCase());
    if (match && (user.npm !== match[0] || user.email.toLowerCase() !== match[2].toLowerCase())) {
      throw new Error(`Email/NPM sudah dipakai oleh akun berbeda: ${match[0]}`);
    }
  }

  let created = 0;
  for (const [npm, name, rawEmail] of students) {
    const email = rawEmail.toLowerCase();
    if (existing.some((user) => user.email.toLowerCase() === email)) continue;
    const emailPrefix = email.split("@")[0].match(/^[a-z]+/)?.[0];
    if (!emailPrefix) throw new Error(`Awalan email tidak valid: ${npm}`);
    const result = await auth.api.signUpEmail({
      body: { email, name, password: `${emailPrefix}12345` },
    });
    if (!result?.user) throw new Error(`Gagal membuat akun: ${npm}`);
    await prisma.user.update({
      where: { id: result.user.id },
      data: { npm, role: "mahasiswa", academicLevel: "S1",
        faculty: "FMIPA", major: "Teknik Informatika" },
    });
    created++;
    console.log(`Dibuat: ${npm} — ${name}`);
  }
  console.log(`Selesai: ${created} dibuat, ${students.length - created} sudah ada.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
