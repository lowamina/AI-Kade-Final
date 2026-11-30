
import math


READ_FUNCTIONS = {
    "get_product_price",
    "get_product_stock",
    "get_customer_debt"
}


WRITE_FUNCTIONS = {
    "add_product",
    "update_stock",
    "set_price",
    "add_naya",
    "record_repayment"
}


ALLOWED_FUNCTIONS = READ_FUNCTIONS | WRITE_FUNCTIONS


STOCK_OPERATIONS = {
    "ADD_STOCK",
    "DEDUCT_STOCK",
    "SET_STOCK"
}


def error_response(code: str, message: str) -> dict:
    return {
        "success": False,
        "error_code": code,
        "message": message
    }


def is_valid_number(value) -> bool:
    if isinstance(value, bool):
        return False

    if not isinstance(value, (int, float)):
        return False

    try:
        return math.isfinite(value)
    except OverflowError:
        return False



def validate_operation(
    function_name: str,
    data: dict
) -> dict | None:

    # Validate request structure
    structure_error = validate_request_structure(
        function_name,
        data
    )

    if structure_error is not None:
        return structure_error

    # Reject unsupported functions
    if function_name not in ALLOWED_FUNCTIONS:
        return error_response(
            "UNSUPPORTED_OPERATION",
            "This operation is not supported."
        )


    # Validate text parameters
    text_fields = [
        "product_name",
        "customer_name",
        "customer_id",
        "unit"
    ]

    for field in text_fields:
        if field in data:
            value = data[field]

            if not isinstance(value, str) or not value.strip():
                return error_response(
                    "INVALID_ARGUMENT",
                    f"{field} must be a non-empty string."
                )

    # Validate numeric parameters
    numeric_fields = [
        "initial_quantity",
        "quantity",
        "selling_price",
        "new_selling_price",
        "amount"
    ]

    for field in numeric_fields:
        if field in data:
            if not is_valid_number(data[field]):
                return error_response(
                    "INVALID_ARGUMENT",
                    f"{field} must be a valid finite number."
                )

    # New product registration
    if function_name == "add_product":

        if data["initial_quantity"] < 0:
            return error_response(
                "INVALID_QUANTITY",
                "Initial quantity cannot be negative."
            )

        if "selling_price" in data:
            if data["selling_price"] <= 0:
                return error_response(
                    "INVALID_PRICE",
                    "Selling price must be greater than zero."
                )

    # Inventory updates
    if function_name == "update_stock":

        operation = data["operation"]
        quantity = data["quantity"]

        if operation not in STOCK_OPERATIONS:
            return error_response(
                "INVALID_OPERATION",
                "Invalid stock operation."
            )

        if operation == "SET_STOCK":

            if quantity < 0:
                return error_response(
                    "INVALID_QUANTITY",
                    "Stock cannot be negative."
                )

        elif quantity <= 0:
            return error_response(
                "INVALID_QUANTITY",
                "Quantity must be greater than zero."
            )

    # Selling price updates
    if function_name == "set_price":

        if data["new_selling_price"] <= 0:
            return error_response(
                "INVALID_PRICE",
                "Selling price must be greater than zero."
            )

    # Debt additions and repayments
    if function_name in {"add_naya", "record_repayment"}:

        if data["amount"] <= 0:
            return error_response(
                "INVALID_AMOUNT",
                "Amount must be greater than zero."
            )

    # No validation errors found
    return None


# OWNER SESSION MANAGEMENT

from dataclasses import dataclass
from contextvars import ContextVar
from contextlib import contextmanager


@dataclass(frozen=True)
class OwnerContext:
    owner_id: str
    shop_id: str


# No owner is authenticated by default
_owner_context: ContextVar[OwnerContext | None] = ContextVar(
    "owner_context",
    default=None
)


@contextmanager
def owner_session(owner_id: str, shop_id: str):
    """
    Internal server-side session binding.

    Only call in production after the backend has verified
    the Firebase identity and shop ownership.
    """

    if not isinstance(owner_id, str) or not owner_id.strip():
        raise ValueError("Owner ID is required.")

    if not isinstance(shop_id, str) or not shop_id.strip():
        raise ValueError("Shop ID is required.")

    context = OwnerContext(
        owner_id=owner_id,
        shop_id=shop_id
    )

    token = _owner_context.set(context)

    try:
        yield context
    finally:
        _owner_context.reset(token)


def get_owner_context() -> OwnerContext | None:
    return _owner_context.get()


def validate_owner_session() -> dict | None:

    if get_owner_context() is None:
        return error_response(
            "AUTHENTICATION_REQUIRED",
            "An authenticated shop owner session is required."
        )

    return None

# TRANSACTION CONFIRMATION MANAGEMENT

import json


_confirmation_context: ContextVar[tuple | None] = ContextVar(
    "confirmation_context",
    default=None
)



def operation_fingerprint(
    function_name: str,
    data: dict
) -> str:

    normalized_data = {}

    for key, value in data.items():

        if isinstance(value, float) and value.is_integer():
            normalized_data[key] = int(value)
        else:
            normalized_data[key] = value

    return json.dumps(
        {
            "function": function_name,
            "arguments": normalized_data
        },
        sort_keys=True,
        ensure_ascii=False,
        allow_nan=False
    )


@contextmanager
def confirmed_operation(
    function_name: str,
    data: dict
):
    """
    Internal confirmation binding.

    In production, only trusted server-side code may
    bind confirmation after verifying owner approval.
    """

    owner = get_owner_context()

    if owner is None:
        raise PermissionError(
            "An authenticated owner is required."
        )

    if function_name not in WRITE_FUNCTIONS:
        raise ValueError(
            "Only modification operations require confirmation."
        )

    fingerprint = operation_fingerprint(
        function_name,
        data
    )

    token = _confirmation_context.set(
        (owner, fingerprint)
    )

    try:
        yield
    finally:
        _confirmation_context.reset(token)


def validate_confirmation(
    function_name: str,
    data: dict
) -> dict | None:

    # Read-only functions do not require confirmation
    if function_name in READ_FUNCTIONS:
        return None

    confirmation = _confirmation_context.get()

    if confirmation is None:
        return error_response(
            "CONFIRMATION_REQUIRED",
            "Explicit owner confirmation is required."
        )

    approved_owner, approved_fingerprint = confirmation

    # Ensure approval belongs to the current owner and shop
    if approved_owner != get_owner_context():
        return error_response(
            "CONFIRMATION_MISMATCH",
            "Confirmation belongs to another owner or shop."
        )

    requested_fingerprint = operation_fingerprint(
        function_name,
        data
    )

    # Ensure the exact operation was approved
    if approved_fingerprint != requested_fingerprint:
        return error_response(
            "CONFIRMATION_MISMATCH",
            "Requested operation does not match owner confirmation."
        )

    # Consume approval within this execution context
    _confirmation_context.set(None)

    return None

# STRICT REQUEST VALIDATION

FUNCTION_PARAMETERS = {
    "get_product_price": (
        {"product_name"}, set()
    ),
    "get_product_stock": (
        {"product_name"}, set()
    ),
    "add_product": (
        {"product_name", "initial_quantity", "unit"},
        {"selling_price"}
    ),
    "update_stock": (
        {"product_name", "operation", "quantity", "unit"},
        set()
    ),
    "set_price": (
        {"product_name", "new_selling_price", "unit"},
        set()
    ),
    "add_naya": (
        {"customer_name", "amount"},
        {"description"}
    ),
    "record_repayment": (
        {"customer_name", "amount"}, set()
    ),
    "get_customer_debt": (
        {"customer_name"}, {"customer_id"}
    )
}


def validate_request_structure(
    function_name: str,
    data: dict
) -> dict | None:

    if not isinstance(function_name, str):
        return error_response(
            "INVALID_ARGUMENT",
            "Invalid function name."
        )

    if function_name not in FUNCTION_PARAMETERS:
        return error_response(
            "UNSUPPORTED_OPERATION",
            "This operation is not supported."
        )

    if not isinstance(data, dict):
        return error_response(
            "INVALID_ARGUMENT",
            "Arguments must be a dictionary."
        )

    if not all(isinstance(key, str) for key in data):
        return error_response(
            "INVALID_ARGUMENT",
            "Parameter names must be strings."
        )

    required, optional = FUNCTION_PARAMETERS[function_name]

    missing = required - data.keys()

    if missing:
        return error_response(
            "MISSING_ARGUMENT",
            f"Missing parameters: {', '.join(sorted(missing))}"
        )

    unexpected = data.keys() - (required | optional)

    if unexpected:
        return error_response(
            "UNEXPECTED_ARGUMENT",
            f"Unexpected parameters: {', '.join(sorted(unexpected))}"
        )

    if "description" in data:
        if not isinstance(data["description"], str):
            return error_response(
                "INVALID_ARGUMENT",
                "Description must be a string."
            )

    if "operation" in data:
        if not isinstance(data["operation"], str):
            return error_response(
                "INVALID_ARGUMENT",
                "Stock operation must be a string."
            )

    return None
