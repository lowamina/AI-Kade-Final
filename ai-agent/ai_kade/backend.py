
from .security import (
    validate_operation,
    validate_owner_session,
    validate_confirmation,
    get_owner_context
)


def execute(function_name: str, data: dict) -> dict:

    # Step 1: Verify owner context
    authentication_error = validate_owner_session()

    if authentication_error is not None:
        return authentication_error

    # Step 2: Validate input
    validation_error = validate_operation(
        function_name,
        data
    )

    if validation_error is not None:
        return validation_error

    # Step 3: Verify transaction confirmation
    confirmation_error = validate_confirmation(
        function_name,
        data
    )

    if confirmation_error is not None:
        return confirmation_error

    # Step 4: Forward the validated request
    return dispatch(
        get_owner_context(),
        function_name,
        data
    )


def dispatch(owner, function_name: str, data: dict) -> dict:
    """
    Forward validated operations to the backend.

    Real database integration is currently disabled.
    """

    return {
        "success": False,
        "error_code": "BACKEND_NOT_CONFIGURED",
        "message": "The backend is not connected yet."
    }
