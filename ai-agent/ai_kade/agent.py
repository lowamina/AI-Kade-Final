
import os
from pathlib import Path
from google.adk.agents.llm_agent import Agent

from .tools import (
    get_product_price,
    get_product_stock,
    add_product,
    update_stock,
    set_price,
    add_naya,
    record_repayment,
    get_customer_debt
)

# Locate the project directory
BASE_DIR = Path(__file__).resolve().parent

# Load permanent system instructions
SYSTEM_INSTRUCTIONS = (
    BASE_DIR / "instructions.txt"
).read_text(encoding="utf-8")

# Define the AI Kade agent
root_agent = Agent(
    name="ai_kade",
    model=os.getenv("GEMINI_MODEL", "gemini-3.8-flash"),
    description=(
        "A multilingual AI shop management assistant "
        "for Sri Lankan retail shop owners."
    ),
    instruction=SYSTEM_INSTRUCTIONS,
    tools=[
        get_product_price,
        get_product_stock,
        add_product,
        update_stock,
        set_price,
        add_naya,
        record_repayment,
        get_customer_debt
    ]
)


