# AI Kade — AI Agent Development

## Overview

A multilingual AI shop management assistant designed
for Sri Lankan retail shop owners using Google Gemini
and Google Agent Development Kit (ADK).

This Python implementation is a development prototype
and reference for the final JavaScript application.

## Features

- Sinhala, Tamil, English and Singlish support
- Voice instruction interpretation
- Printed and handwritten invoice processing
- Product registration
- Inventory management
- Selling price management
- Naya Potha debt management
- Owner confirmation safeguards

## Implemented Tools

1. get_product_price
2. get_product_stock
3. add_product
4. update_stock
5. set_price
6. add_naya
7. record_repayment
8. get_customer_debt

## Project Structure

- agent.py: ADK agent configuration
- instructions.txt: System Instructions V3.1
- tools.py: Eight Python tool interfaces
- security.py: Local security and input validation
- backend.py: Backend integration interface
- tests/mock_backend.py: Simulated database
- tests/test_tools.py: Automated tool tests

## Installation

Tested using Python 3.14.10 and Google ADK 2.15.1.

From the ai-agent directory:

    python3 -m venv .venv
    source .venv/bin/activate
    python -m pip install -r requirements.txt

Windows activation:

    .venv\Scripts\activate

## API Configuration

For live Gemini development, create ai_kade/.env:

    GOOGLE_GENAI_USE_VERTEXAI=FALSE
    GOOGLE_API_KEY=YOUR_OWN_API_KEY

The API key is not included in this repository.
Never commit credentials to GitHub.

## Testing

Run the automated mock backend tests:

    python -m unittest discover -s tests -v

Development validation results:

- Function schema validation: 8/8
- Input validation: 8/8
- Owner context validation: 7/7
- Transaction confirmation: 9/9
- Strict request validation: 7/7
- Automated mock backend tests: 15/15

Total: 54/54 local checks passed.

No Gemini API requests or real Firebase operations
were required for these local checks.

## Security

The prototype implements:

- Owner context validation
- Strict request parameter validation
- Exact transaction confirmation matching
- Local confirmation reuse prevention
- Rejection of invalid quantities and monetary amounts
- Simulated shop isolation

## Integration Status

This Python agent is a development prototype.

The final application uses a separate JavaScript backend.

Live Gemini testing through ADK, production Firebase
authentication, persistent transaction protection,
concurrent transaction handling and real database
integration remain pending for this Python version.

The mock backend is strictly for testing and must not
be used as a production database.

