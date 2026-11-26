"""
Pakistani names and mobile numbers for the synthetic data (used by generate_data.py).

Why not Faker? Faker's en_PK locale has only male first names, many of them rare
("Jahdari", "Lajlaj"), and some that are not Pakistani at all ("Daniel"). It has no
Pakistani phone format either. These short lists of COMMON names look like a real
customer base. Every combination is invented: no real person is represented.

All functions take the caller's random.Random, so the output is reproducible.
"""

MALE_FIRST = [
    "Muhammad", "Ahmed", "Ali", "Hassan", "Hussain", "Usman", "Bilal", "Hamza", "Umar",
    "Abdullah", "Faisal", "Imran", "Kamran", "Adnan", "Asad", "Fahad", "Saad", "Zain",
    "Haris", "Danish", "Shahid", "Tariq", "Waqas", "Junaid", "Noman", "Rizwan", "Salman",
    "Shoaib", "Waleed", "Yasir", "Zubair", "Arslan", "Awais", "Farhan", "Haider", "Irfan",
    "Kashif", "Mohsin", "Nadeem", "Naveed", "Qasim", "Rehan", "Sohail", "Talha", "Umair",
    "Wasim", "Zeeshan", "Ammar", "Ibrahim", "Mustafa",
]

FEMALE_FIRST = [
    "Ayesha", "Fatima", "Zainab", "Maryam", "Sana", "Hira", "Amna", "Mahnoor", "Iqra",
    "Areeba", "Sadia", "Saba", "Rabia", "Nida", "Mehwish", "Kiran", "Sidra", "Bushra",
    "Farah", "Huma", "Javeria", "Komal", "Laiba", "Madiha", "Nimra", "Rida", "Saima",
    "Samina", "Shazia", "Tahira", "Uzma", "Warda", "Zara", "Aleena", "Anum", "Asma",
    "Eman", "Hafsa", "Khadija", "Noor",
]

SURNAMES = [
    "Khan", "Ahmed", "Ali", "Malik", "Hussain", "Butt", "Chaudhry", "Qureshi", "Sheikh",
    "Raza", "Abbasi", "Mirza", "Siddiqui", "Javed", "Iqbal", "Akhtar", "Shah", "Bhatti",
    "Awan", "Rana", "Gillani", "Hashmi", "Kazmi", "Naqvi", "Rizvi", "Zaidi", "Khattak",
    "Yousafzai", "Afridi", "Jatoi", "Memon", "Baig", "Cheema", "Warraich", "Gondal",
    "Janjua", "Satti", "Kiani", "Niazi", "Tareen", "Durrani", "Lodhi", "Ansari", "Farooqi",
    "Rehman", "Aslam", "Anwar", "Saleem", "Nawaz", "Mughal",
]

# Real Pakistani mobile network prefixes (03XX): Jazz 030x/032x, Zong 031x,
# Ufone 033x, Telenor 034x. Numbers are random, so they are fake but well-formed.
MOBILE_PREFIXES = (
    [f"030{d}" for d in range(10)] + [f"031{d}" for d in range(9)]
    + [f"032{d}" for d in range(5)] + [f"033{d}" for d in range(7)] + [f"034{d}" for d in range(9)]
)

# The format stored in the database; schema.sql enforces it with a CHECK.
MOBILE_PATTERN = r"^03[0-9]{2}-[0-9]{7}$"


def person(rng, gender=None):
    """(first, last) for a random person. gender: 'm', 'f' or None (about 50/50)."""
    if gender is None:
        gender = "m" if rng.random() < 0.5 else "f"
    first = rng.choice(MALE_FIRST if gender == "m" else FEMALE_FIRST)
    return first, rng.choice(SURNAMES)


def surname(rng):
    return rng.choice(SURNAMES)


def mobile(rng):
    """A Pakistani mobile number in the stored format 03XX-XXXXXXX, e.g. 0321-4567890."""
    return f"{rng.choice(MOBILE_PREFIXES)}-{rng.randint(0, 9_999_999):07d}"
