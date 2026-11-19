import sys
import os
from sqlalchemy.orm import Session
from datetime import datetime, timezone

from .database import SessionLocal, engine, Base
from .models import Item, Claim, User

# Sample College Campus Seed Data
SAMPLE_ITEMS = [
    {
        "title": "Apple AirPods Pro (2nd Gen)",
        "description": "White wireless earbuds in MagSafe charging case with a green silicone lanyard. Left on desk.",
        "category": "Electronics",
        "status": "lost",
        "location": "Library 2nd Floor Silent Study Area",
        "date_event": "2026-11-18",
        "contact_info": "david.chen@campus.edu",
        "image_url": None,
    },
    {
        "title": "AirPods Pro with Green Silicone Case",
        "description": "Found a white charging case with green silicone cover and lanyard left on cubicle desk 14.",
        "category": "Electronics",
        "status": "found",
        "location": "Library 2nd Floor Study Cubicle #14",
        "date_event": "2026-11-18",
        "contact_info": "library-staff@campus.edu",
        "image_url": None,
    },
    {
        "title": "Hydro Flask 32oz Water Bottle (Cobalt Blue)",
        "description": "Dark blue insulated water bottle covered in engineering and National Parks stickers. Has a slight dent at the bottom.",
        "category": "Accessories",
        "status": "lost",
        "location": "Recreation Center Gym Basketball Courts",
        "date_event": "2026-11-17",
        "contact_info": "marcus.v@campus.edu",
        "image_url": None,
    },
    {
        "title": "Blue Insulated Flask with Stickers",
        "description": "Metal water flask with multiple mountain and outdoor stickers found on gym bleachers.",
        "category": "Accessories",
        "status": "found",
        "location": "Recreation Center Gym Bleachers",
        "date_event": "2026-11-17",
        "contact_info": "gym-frontdesk@campus.edu",
        "image_url": None,
    },
    {
        "title": "Texas Instruments TI-84 Plus CE Calculator",
        "description": "Black graphing calculator with slide cover. Name 'Marcus V.' written on the inside of the cover.",
        "category": "Electronics",
        "status": "lost",
        "location": "Mathematics Hall Room 302",
        "date_event": "2026-11-19",
        "contact_info": "marcus.v@campus.edu",
        "image_url": None,
    },
    {
        "title": "TI-84 Graphing Calculator",
        "description": "Found black graphing calculator under desk in Math Hall after Calculus III lecture.",
        "category": "Electronics",
        "status": "found",
        "location": "Mathematics Hall Room 302",
        "date_event": "2026-11-19",
        "contact_info": "math-dept@campus.edu",
        "image_url": None,
    },
    {
        "title": "University Student ID Card - Jordan Miller",
        "description": "Official campus smart card with student ID #904821 and campus transit pass sticker.",
        "category": "ID Card",
        "status": "lost",
        "location": "Student Union Dining Hall",
        "date_event": "2026-11-19",
        "contact_info": "jordan.m@campus.edu",
        "image_url": None,
    },
    {
        "title": "Student ID Card for Jordan Miller",
        "description": "Turned in to Student Union front desk by cafeteria staff after lunch rush.",
        "category": "ID Card",
        "status": "found",
        "location": "Student Union Information Desk",
        "date_event": "2026-11-19",
        "contact_info": "union-info@campus.edu",
        "image_url": None,
    },
    {
        "title": "Organic Chemistry 8th Edition (Wade)",
        "description": "Heavy hardcover textbook with yellow sticky tabs in chapter 12. Left near the printer.",
        "category": "Books",
        "status": "lost",
        "location": "Science Library Printing Station",
        "date_event": "2026-11-16",
        "contact_info": "charlotte.b@campus.edu",
        "image_url": None,
    },
    {
        "title": "Chemistry Hardcover Textbook (Wade)",
        "description": "Organic chemistry book with sticky bookmarks found on table near 1st floor printer.",
        "category": "Books",
        "status": "found",
        "location": "Science Library 1st Floor",
        "date_event": "2026-11-16",
        "contact_info": "science-lib@campus.edu",
        "image_url": None,
    },
    {
        "title": "Set of 3 Keys on Brass Carabiner",
        "description": "Two brass dorm keys and one car key on a red paracord lanyard with a silver carabiner.",
        "category": "Keys",
        "status": "lost",
        "location": "North Quad Lawn near fountain",
        "date_event": "2026-11-18",
        "contact_info": "kevin.s@campus.edu",
        "image_url": None,
    },
    {
        "title": "Brass Keys with Red Lanyard",
        "description": "Found dropped near fountain benches on north quad grass.",
        "category": "Keys",
        "status": "found",
        "location": "North Quad Benches",
        "date_event": "2026-11-18",
        "contact_info": "campus-security@campus.edu",
        "image_url": None,
    },
    {
        "title": "Black North Face Windbreaker Jacket (Size L)",
        "description": "Black lightweight hooded jacket forgotten on chair back during CS lecture.",
        "category": "Clothing",
        "status": "lost",
        "location": "Engineering Block B Lecture Hall 1",
        "date_event": "2026-11-15",
        "contact_info": "alec.t@campus.edu",
        "image_url": None,
    },
    {
        "title": "Gray JanSport Backpack",
        "description": "Gray backpack containing lecture notebooks, pens, and an umbrella. Safely stored with campus security.",
        "category": "Other",
        "status": "found",
        "location": "Campus Security Office (Lost & Found Desk)",
        "date_event": "2026-11-19",
        "contact_info": "security-desk@campus.edu",
        "image_url": None,
    }
]

SAMPLE_CLAIMS = [
    {
        "item_title_target": "AirPods Pro with Green Silicone Case",
        "claimant_name": "David Chen",
        "claimant_contact": "david.chen@campus.edu",
        "proof_description": "Small dark mark on left stem, engraving on inside of case lid says 'DC 2024'.",
        "status": "pending"
    },
    {
        "item_title_target": "Student ID Card for Jordan Miller",
        "claimant_name": "Jordan Miller",
        "claimant_contact": "jordan.m@campus.edu",
        "proof_description": "My student ID number is 904821 and I have a photo matching the card on my campus portal.",
        "status": "pending"
    }
]


def seed_database(db: Session) -> dict:
    """
    Idempotent database seeding.
    Checks whether records exist before inserting to avoid duplicates on multiple executions.
    """
    # Ensure tables exist
    Base.metadata.create_all(bind=engine)

    items_seeded = 0
    items_skipped = 0
    claims_seeded = 0
    claims_skipped = 0

    # 1. Seed Items
    item_map = {}
    for item_data in SAMPLE_ITEMS:
        # Check idempotency by title, status, and location
        existing = db.query(Item).filter(
            Item.title == item_data["title"],
            Item.status == item_data["status"],
            Item.location == item_data["location"]
        ).first()

        if existing:
            items_skipped += 1
            item_map[existing.title] = existing
        else:
            new_item = Item(
                title=item_data["title"],
                description=item_data["description"],
                category=item_data["category"],
                status=item_data["status"],
                location=item_data["location"],
                date_event=item_data.get("date_event"),
                contact_info=item_data.get("contact_info"),
                image_url=item_data.get("image_url"),
                is_approved=True
            )
            db.add(new_item)
            db.flush()  # assign ID
            item_map[new_item.title] = new_item
            items_seeded += 1

    db.commit()

    # 2. Seed Claims
    for claim_data in SAMPLE_CLAIMS:
        target_item = item_map.get(claim_data["item_title_target"])
        if not target_item:
            # Look up in DB
            target_item = db.query(Item).filter(Item.title == claim_data["item_title_target"]).first()

        if not target_item:
            continue

        existing_claim = db.query(Claim).filter(
            Claim.item_id == target_item.id,
            Claim.claimant_name == claim_data["claimant_name"]
        ).first()

        if existing_claim:
            claims_skipped += 1
        else:
            new_claim = Claim(
                item_id=target_item.id,
                claimant_name=claim_data["claimant_name"],
                claimant_contact=claim_data["claimant_contact"],
                proof_description=claim_data["proof_description"],
                status=claim_data.get("status", "pending")
            )
            db.add(new_claim)
            claims_seeded += 1

    db.commit()

    return {
        "status": "success",
        "items_seeded": items_seeded,
        "items_skipped": items_skipped,
        "claims_seeded": claims_seeded,
        "claims_skipped": claims_skipped,
        "message": f"Seeding complete: {items_seeded} items added ({items_skipped} skipped), {claims_seeded} claims added ({claims_skipped} skipped)."
    }


if __name__ == "__main__":
    db = SessionLocal()
    try:
        result = seed_database(db)
        print(result["message"])
    finally:
        db.close()
