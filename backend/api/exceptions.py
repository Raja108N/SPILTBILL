from rest_framework.views import exception_handler


def _first_message(data):
    if isinstance(data, dict):
        for value in data.values():
            message = _first_message(value)
            if message:
                return message
    elif isinstance(data, (list, tuple)):
        for value in data:
            message = _first_message(value)
            if message:
                return message
    elif data:
        return str(data)
    return None


def with_error_message(exc, context):
    """Give every error the same shape: {'error': message, 'details': ...}."""
    response = exception_handler(exc, context)
    if response is not None:
        response.data = {'error': _first_message(response.data) or 'Something went wrong.',
                         'details': response.data}
    return response
