"""Create the first administrator through a local interactive CLI."""
from getpass import getpass

from pydantic import EmailStr, TypeAdapter, ValidationError
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError

from .database import SessionLocal
from .models import User
from .security import hash_password


def main() -> int:
    db = SessionLocal()
    try:
        if db.query(User.id).filter(User.role == "admin").first():
            print("An administrator already exists; bootstrap creation is disabled.")
            return 1

        full_name = input("Administrator full name: ").strip()
        if len(full_name) < 2:
            print("Full name must contain at least 2 characters.")
            return 1

        try:
            email = str(TypeAdapter(EmailStr).validate_python(input("Administrator email: ").strip())).casefold()
        except ValidationError:
            print("Enter a valid email address.")
            return 1

        if db.query(User.id).filter(func.lower(User.email) == email).first():
            print("An account already uses that email. No account was changed.")
            return 1

        password = getpass("Administrator password (at least 12 characters): ")
        confirm = getpass("Confirm password: ")
        if len(password) < 12 or len(password) > 128:
            print("Password must contain between 12 and 128 characters.")
            return 1
        if password != confirm:
            print("Passwords did not match.")
            return 1

        db.add(User(
            email=email,
            full_name=full_name,
            hashed_password=hash_password(password),
            role="admin",
        ))
        db.commit()
        print("Administrator account created.")
        return 0
    except IntegrityError:
        db.rollback()
        print("The email already exists. No account was changed.")
        return 1
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
