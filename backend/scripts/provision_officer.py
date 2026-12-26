import argparse
import getpass
import re
import sys

from sqlalchemy import func, or_, select
from sqlalchemy.exc import SQLAlchemyError

from app.core.security import hash_password
from app.database.session import Base, SessionLocal, engine
from app.models import OfficerAccess, User


DEFAULT_LOGIN_ID = "Indian Rescue Commander"
DEFAULT_EMAIL = "indianrescuecommander@gmail.com"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Create the initial SafeSteps officer account once."
    )
    parser.add_argument("--login-id", default=DEFAULT_LOGIN_ID)
    parser.add_argument("--email", default=DEFAULT_EMAIL)
    parser.add_argument(
        "--grant-existing-user",
        action="store_true",
        help="Explicitly authorize an already existing matching user account.",
    )
    return parser.parse_args()


def prompt_password() -> str:
    while True:
        password = getpass.getpass("Officer password (input is hidden): ")
        confirmation = getpass.getpass("Confirm officer password: ")
        if password != confirmation:
            print("Passwords do not match.", file=sys.stderr)
            continue
        if (
            len(password) < 12
            or not re.search(r"[A-Z]", password)
            or not re.search(r"[a-z]", password)
            or not re.search(r"\d", password)
            or not re.search(r"[^A-Za-z0-9\s]", password)
        ):
            print(
                "Use at least 12 characters including uppercase, lowercase, "
                "a number, and a symbol.",
                file=sys.stderr,
            )
            continue
        return password


def provision() -> int:
    args = parse_args()
    login_id = args.login_id.strip()
    email = args.email.strip().lower()
    if not login_id or not email or "@" not in email:
        print("A valid officer login ID and email address are required.", file=sys.stderr)
        return 2

    db = SessionLocal()
    try:
        Base.metadata.create_all(bind=engine)
        existing_users = db.scalars(
            select(User).where(
                or_(
                    func.lower(User.email) == email,
                    func.lower(User.name) == login_id.lower(),
                )
            )
        ).all()
        if len(existing_users) > 1:
            print(
                "The login ID and email match different accounts; resolve this manually.",
                file=sys.stderr,
            )
            return 2

        user = existing_users[0] if existing_users else None
        access = None
        if user is not None:
            if user.email != email or user.name.casefold() != login_id.casefold():
                print(
                    "An existing account conflicts with the requested officer identity.",
                    file=sys.stderr,
                )
                return 2
            access = db.get(OfficerAccess, user.id)
            if access is not None and access.is_active:
                print("The officer account is already provisioned; no changes made.")
                return 0
            if not args.grant_existing_user:
                print(
                    "A matching ordinary account already exists. Review it and rerun "
                    "with --grant-existing-user only if authorization is intended.",
                    file=sys.stderr,
                )
                return 2
            if access is not None:
                access.is_active = True
            password = None
        else:
            password = prompt_password()
            user = User(
                name=login_id,
                email=email,
                phone=None,
                password_hash=hash_password(password),
            )
            db.add(user)
            db.flush()

        if user is None:
            print("Officer account could not be resolved.", file=sys.stderr)
            return 1
        if access is None:
            db.add(OfficerAccess(user_id=user.id, is_active=True))
        db.commit()
        print("Officer account provisioned. The password was not displayed or logged.")
        return 0
    except SQLAlchemyError:
        db.rollback()
        print("Database operation failed; no officer account was provisioned.", file=sys.stderr)
        return 1
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(provision())
