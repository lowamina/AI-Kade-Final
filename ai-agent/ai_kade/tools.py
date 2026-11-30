
from typing import Literal
from .backend import execute


# 1. Retrieve product price
def get_product_price(product_name: str) -> dict:
    """
    Retrieve the verified selling price of a product belonging
    to the authenticated shop owner's shop.

    This is a read-only operation. Never invent prices.

    Args:
        product_name: Product name including size, brand
            or variant when specified.
    """
    return execute(
        "get_product_price",
        {"product_name": product_name}
    )


# 2. Retrieve product stock
def get_product_stock(product_name: str) -> dict:
    """
    Retrieve the current stock quantity and availability.

    Distinguish between zero stock, missing products,
    ambiguous products and failed database lookups.

    This function does not modify inventory.

    Args:
        product_name: Product name including size, brand
            or variant when specified.
    """
    return execute(
        "get_product_stock",
        {"product_name": product_name}
    )


# 3. Register a new product
def add_product(
    product_name: str,
    initial_quantity: float,
    unit: str,
    selling_price: float | None = None
) -> dict:
    """
    Register a completely new product after verifying that
    it does not already exist and obtaining owner confirmation.

    Never use this function to replenish existing products.
    The backend must prevent duplicate registrations and
    generate a unique product ID.

    Args:
        product_name: Name including brand or package size.
        initial_quantity: Initial stock, zero or greater.
        unit: Measurement unit such as piece, kg, pack,
            bottle, loaf or litre.
        selling_price: Optional retail selling price in LKR.
            Must be greater than zero if provided.
            Never use supplier purchase cost as retail price.
    """
    data = {
        "product_name": product_name,
        "initial_quantity": initial_quantity,
        "unit": unit
    }

    if selling_price is not None:
        data["selling_price"] = selling_price

    return execute("add_product", data)


# 4. Update existing inventory
def update_stock(
    product_name: str,
    operation: Literal[
        "ADD_STOCK",
        "DEDUCT_STOCK",
        "SET_STOCK"
    ],
    quantity: float,
    unit: str
) -> dict:
    """
    Modify the inventory of an existing product.

    Obtain explicit owner confirmation before modification.
    Do not create new products or allow negative inventory.

    The backend must validate authorization, confirmation,
    product identity and current stock limits.

    Args:
        product_name: Name of the existing product.
        operation: ADD_STOCK, DEDUCT_STOCK or SET_STOCK.
        quantity: Positive for ADD_STOCK and DEDUCT_STOCK.
            Non-negative for SET_STOCK.
        unit: Verified measurement unit.
    """
    return execute(
        "update_stock",
        {
            "product_name": product_name,
            "operation": operation,
            "quantity": quantity,
            "unit": unit
        }
    )


# 5. Update selling price
def set_price(
    product_name: str,
    new_selling_price: float,
    unit: str
) -> dict:
    """
    Update the retail selling price of an existing product
    after obtaining explicit owner confirmation.

    Do not modify inventory or supplier purchase prices.

    Args:
        product_name: Product name including size or variant.
        new_selling_price: New retail price in LKR,
            greater than zero.
        unit: Selling unit such as piece, kg, pack or loaf.
    """
    return execute(
        "set_price",
        {
            "product_name": product_name,
            "new_selling_price": new_selling_price,
            "unit": unit
        }
    )


# 6. Add customer debt
def add_naya(
    customer_name: str,
    amount: float,
    description: str | None = None
) -> dict:
    """
    Record a new debt entry in the shop's Naya Potha.

    Uniquely identify the customer and obtain explicit
    owner confirmation before recording debt.

    Preserve financial history. Do not modify inventory.

    Args:
        customer_name: Name of the identified customer.
        amount: Debt amount in LKR, greater than zero.
        description: Optional transaction details supplied
            by the owner. Never invent missing details.
    """
    data = {
        "customer_name": customer_name,
        "amount": amount
    }

    if description is not None:
        data["description"] = description

    return execute("add_naya", data)


# 7. Record customer repayment
def record_repayment(
    customer_name: str,
    amount: float
) -> dict:
    """
    Record a customer's debt repayment after obtaining
    explicit owner confirmation.

    The backend must prevent repayments exceeding the
    outstanding debt and preserve transaction history.

    This function does not modify inventory.

    Args:
        customer_name: Name of the identified customer.
        amount: Repayment amount in LKR, greater than zero
            and not exceeding the outstanding debt.
    """
    return execute(
        "record_repayment",
        {
            "customer_name": customer_name,
            "amount": amount
        }
    )


# 8. Retrieve outstanding customer debt
def get_customer_debt(
    customer_name: str,
    customer_id: str | None = None
) -> dict:
    """
    Retrieve a customer's outstanding debt from the
    authenticated shop owner's private Naya Potha.

    Distinguish between missing customers, ambiguous
    identities, zero debt and failed database lookups.

    This is a read-only operation.

    Args:
        customer_name: Name of the customer.
        customer_id: Optional verified customer ID.
            Never invent an ID.
    """
    data = {"customer_name": customer_name}

    if customer_id is not None:
        data["customer_id"] = customer_id

    return execute("get_customer_debt", data)
