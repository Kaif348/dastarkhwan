"""
Pakistani names, fake mobile numbers and street lines for the synthetic data
(used by generate_data.py).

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

# Phone numbers: every generated person gets a number from ONE clearly fake block,
# 0300-0000000 .. 0300-0000099. Pakistan has no reserved "fictional" range (like the
# US 555 numbers), so random 03XX numbers could belong to real people. A block of
# zeros is obviously not a real subscriber, and it still passes the 03XX-XXXXXXX CHECK.
FAKE_MOBILE_PREFIX = "0300-00000"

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


def fake_mobile(n):
    """Fake but well-formed mobile number for person number n: 0300-00000xx.
    Deterministic (no random numbers), so it never shifts the name stream."""
    return f"{FAKE_MOBILE_PREFIX}{n % 100:02d}"


# Street lines in the local style of each area. Islamabad sectors are split into
# four sub-sectors (G-9/1 .. G-9/4) with numbered streets and houses; Blue Area is
# the office strip along Jinnah Avenue; Saddar (Rawalpindi) uses named roads.
SADDAR_ROADS = ["Bank Road", "Haider Road", "Kashmir Road", "Adamjee Road", "Murree Road", "Hospital Road"]


def street_line(rng, area):
    """e.g. 'House 12, Street 4, G-9/2', 'Office 7, Plaza 15, Jinnah Avenue, Blue Area'."""
    if area == "Blue Area":
        return f"Office {rng.randint(1, 40)}, Plaza {rng.randint(1, 60)}, Jinnah Avenue, Blue Area"
    if area == "Saddar (Rawalpindi)":
        return f"House {rng.randint(1, 300)}, {rng.choice(SADDAR_ROADS)}, Saddar, Rawalpindi"
    return f"House {rng.randint(1, 999)}, Street {rng.randint(1, 60)}, {area}/{rng.randint(1, 4)}"
