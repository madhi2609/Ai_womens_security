import logging
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.routes.auth import get_current_user
from app.core.config import settings
from app.database.session import get_db
from app.models import ChatConversation, ChatMessage, User
from app.schemas import (
    ChatConversationDetail,
    ChatConversationPage,
    ChatConversationResponse,
    ChatConversationRenameRequest,
    ChatMessageRequest,
    ChatMessageResponse,
)
from app.services.chat_provider import ChatProviderError, generate_ai_reply

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/chat", tags=["chat"])
_rate_lock = threading.Lock()
_user_requests: dict[int, deque[float]] = defaultdict(deque)


def _owned_conversation(db: Session, conversation_id: int, user_id: int) -> ChatConversation:
    conversation = db.scalar(select(ChatConversation).where(
        ChatConversation.id == conversation_id,
        ChatConversation.user_id == user_id,
    ))
    if conversation is None:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return conversation


def _rate_limit(user_id: int) -> None:
    now = time.monotonic()
    with _rate_lock:
        attempts = _user_requests[user_id]
        while attempts and now - attempts[0] >= 3600:
            attempts.popleft()
        if len(attempts) >= settings.ai_requests_per_hour:
            raise HTTPException(status_code=429, detail="Chat request limit reached. Please try again later.")
        attempts.append(now)


@router.get("/conversations", response_model=ChatConversationPage)
def list_conversations(
    limit: int = Query(default=20, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    base_query = select(ChatConversation).where(ChatConversation.user_id == user.id)
    total = db.scalar(select(func.count()).select_from(base_query.subquery())) or 0
    rows = db.scalars(
        base_query.order_by(ChatConversation.updated_at.desc(), ChatConversation.id.desc())
        .limit(limit)
        .offset(offset)
    ).all()
    return ChatConversationPage(
        items=[ChatConversationResponse.model_validate(row) for row in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.post("/conversations", response_model=ChatConversationResponse, status_code=status.HTTP_201_CREATED)
def create_conversation(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    conversation = ChatConversation(user_id=user.id, title="New conversation", language="en")
    db.add(conversation)
    db.commit()
    db.refresh(conversation)
    return conversation


@router.delete("/conversations", status_code=status.HTTP_204_NO_CONTENT)
def delete_all_conversations(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    owned_ids = select(ChatConversation.id).where(ChatConversation.user_id == user.id)
    db.execute(delete(ChatMessage).where(ChatMessage.conversation_id.in_(owned_ids)))
    db.execute(delete(ChatConversation).where(ChatConversation.user_id == user.id))
    db.commit()


@router.get("/conversations/{conversation_id}", response_model=ChatConversationDetail)
def get_conversation(conversation_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    conversation = _owned_conversation(db, conversation_id, user.id)
    messages = db.scalars(select(ChatMessage).where(
        ChatMessage.conversation_id == conversation.id
    ).order_by(ChatMessage.id.asc())).all()
    return {**conversation.__dict__, "messages": messages}


@router.patch("/conversations/{conversation_id}", response_model=ChatConversationResponse)
def rename_conversation(
    conversation_id: int,
    payload: ChatConversationRenameRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    conversation = _owned_conversation(db, conversation_id, user.id)
    conversation.title = payload.title
    conversation.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(conversation)
    return conversation


@router.delete("/conversations/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_conversation(conversation_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    conversation = _owned_conversation(db, conversation_id, user.id)
    db.delete(conversation)
    db.commit()


@router.post("/conversations/{conversation_id}/messages", response_model=list[ChatMessageResponse])
def send_message(
    conversation_id: int,
    payload: ChatMessageRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    conversation = _owned_conversation(db, conversation_id, user.id)

    user_message = None
    client_message_id = payload.client_message_id
    if client_message_id:
        user_message = db.scalar(
            select(ChatMessage).where(
                ChatMessage.conversation_id == conversation.id,
                ChatMessage.role == "user",
                ChatMessage.client_message_id == client_message_id,
            )
        )
        if user_message and user_message.content != payload.message:
            raise HTTPException(status_code=409, detail="This retry ID belongs to a different message.")
        if user_message:
            existing_answer = db.scalar(
                select(ChatMessage).where(
                    ChatMessage.conversation_id == conversation.id,
                    ChatMessage.role == "assistant",
                    ChatMessage.client_message_id == client_message_id,
                )
            )
            if existing_answer:
                return [user_message, existing_answer]
        _rate_limit(user.id)
        if user_message:
            user_message.status = "pending"
        else:
            now = datetime.now(timezone.utc)
            user_message = ChatMessage(
                conversation_id=conversation.id,
                role="user",
                content=payload.message,
                client_message_id=client_message_id,
                status="pending",
                created_at=now,
            )
            db.add(user_message)
            if conversation.title == "New conversation":
                conversation.title = payload.message[:117].strip() + ("..." if len(payload.message) > 120 else "")
            conversation.language = payload.language
            conversation.updated_at = now
        try:
            db.commit()
            db.refresh(user_message)
        except IntegrityError:
            db.rollback()
            user_message = db.scalar(
                select(ChatMessage).where(
                    ChatMessage.conversation_id == conversation_id,
                    ChatMessage.role == "user",
                    ChatMessage.client_message_id == client_message_id,
                )
            )
            if user_message is None or user_message.content != payload.message:
                raise HTTPException(status_code=409, detail="This message could not be safely retried.") from None

        # Serialize retries for this conversation. After waiting for an earlier
        # request, recheck whether it already committed an assistant response.
        db.scalar(
            select(ChatConversation)
            .where(ChatConversation.id == conversation_id, ChatConversation.user_id == user.id)
            .with_for_update()
        )
        existing_answer = db.scalar(
            select(ChatMessage).where(
                ChatMessage.conversation_id == conversation.id,
                ChatMessage.role == "assistant",
                ChatMessage.client_message_id == client_message_id,
            )
        )
        if existing_answer:
            db.refresh(user_message)
            return [user_message, existing_answer]

        previous_messages = db.scalars(
            select(ChatMessage)
            .where(ChatMessage.conversation_id == conversation.id, ChatMessage.id < user_message.id)
            .order_by(ChatMessage.id.desc())
            .limit(19)
        ).all()
        context = [{"role": item.role, "content": item.content} for item in reversed(previous_messages)]
        context.append({"role": "user", "content": user_message.content})
    else:
        _rate_limit(user.id)
        previous_messages = db.scalars(
            select(ChatMessage)
            .where(ChatMessage.conversation_id == conversation.id)
            .order_by(ChatMessage.id.desc())
            .limit(20)
        ).all()
        context = [{"role": item.role, "content": item.content} for item in reversed(previous_messages)]
        context.append({"role": "user", "content": payload.message})

    try:
        answer = generate_ai_reply(context, payload.language)
    except ChatProviderError as exc:
        if user_message is not None:
            user_message.status = "failed"
            db.commit()
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from None
    except Exception as exc:
        logger.exception("Unexpected AI safety assistant error.")
        if user_message is not None:
            user_message.status = "failed"
            db.commit()
        raise HTTPException(
            status_code=502,
            detail="The AI safety assistant is temporarily unavailable. Please try again.",
        ) from exc

    now = datetime.now(timezone.utc)
    if user_message is None:
        user_message = ChatMessage(conversation_id=conversation.id, role="user", content=payload.message, status="completed", created_at=now)
        db.add(user_message)
        if conversation.title == "New conversation":
            conversation.title = payload.message[:117].strip() + ("..." if len(payload.message) > 120 else "")
    else:
        user_message.status = "completed"
    conversation.language = payload.language
    conversation.updated_at = now
    assistant_message = ChatMessage(
        conversation_id=conversation.id,
        role="assistant",
        content=answer,
        client_message_id=client_message_id,
        status="completed",
        created_at=now,
    )
    db.add(assistant_message)
    db.commit()
    db.refresh(user_message)
    db.refresh(assistant_message)
    return [user_message, assistant_message]
