"""Phone numbers and street addresses together (audit round 1, finding M5). The work is in masking_phone.py and masking_address.py; this
mirrors backend/src/ai/privacy/maskContact.js one to one."""

from __future__ import annotations

from ai_service.capabilities.masking_address import ADDRESS, mask_addresses
from ai_service.capabilities.masking_phone import PHONE, mask_phones

__all__ = ["ADDRESS", "PHONE", "mask_addresses", "mask_contact_details", "mask_phones"]


def mask_contact_details(text: str) -> str:
    return mask_addresses(mask_phones(text))
