from tutor_rag.contracts.rag import HistoryMessage


def last_tutor_message(history: list[HistoryMessage]) -> HistoryMessage | None:
    return next((message for message in reversed(history)
                 if message.sender_type == "ai" and message.content.strip()), None)


def history_excerpt(content: str, limit: int) -> str:
    """Keep both the explanation and the closing question in older turns."""
    if len(content) <= limit:
        return content
    marker = "\n[…]\n"
    head = (limit - len(marker)) // 2
    tail = limit - len(marker) - head
    return content[:head] + marker + content[-tail:]


def conversation_history(
    history: list[HistoryMessage], *, count: int, content_limit: int,
) -> list[dict]:
    latest_tutor = last_tutor_message(history)
    selected = [message for message in history if message.content.strip()][-count:]
    if latest_tutor and all(message is not latest_tutor for message in selected):
        selected = [latest_tutor, *selected[-(count - 1):]] if count > 1 else [latest_tutor]
    return [
        {
            "id": message.id,
            "role": message.sender_type,
            "indicatorId": message.indicator_id,
            "content": message.content if message is latest_tutor
            else history_excerpt(message.content, content_limit),
        }
        for message in selected
    ]
