import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent



def env_list(name):
    return [v.strip() for v in os.environ.get(name, '').split(',') if v.strip()]


def load_secret_key():
    """DJANGO_SECRET_KEY, or a random key kept in a git-ignored file."""
    if os.environ.get('DJANGO_SECRET_KEY'):
        return os.environ['DJANGO_SECRET_KEY']
    path = BASE_DIR / '.secret_key'
    try:
        with open(path, 'x') as f:
            f.write(secrets.token_urlsafe(50))
    except FileExistsError:
        pass
    return path.read_text().strip()


SECRET_KEY = load_secret_key()

DEBUG = os.environ.get('DJANGO_DEBUG', '').lower() in ('1', 'true', 'yes')

ALLOWED_HOSTS = ['87.106.96.173', 'localhost', '127.0.0.1', 'spiltbill.netlify.app',
                 *env_list('DJANGO_ALLOWED_HOSTS')]

SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
USE_X_FORWARDED_HOST = True


INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'rest_framework',
    'corsheaders',
    'api',
]

MIDDLEWARE = [
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'spiltbill_backend.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'spiltbill_backend.wsgi.application'

DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.sqlite3',
        'NAME': os.environ.get('DJANGO_DB_PATH', BASE_DIR / 'db.sqlite3'),
    }
}

AUTH_PASSWORD_VALIDATORS = [
    {
        'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator',
    },
]

LANGUAGE_CODE = 'en-gb'

TIME_ZONE = 'Europe/London'

USE_I18N = True

USE_TZ = True

STATIC_URL = 'static/'

# Media files
MEDIA_URL = '/media/'
MEDIA_ROOT = os.environ.get('DJANGO_MEDIA_ROOT', os.path.join(BASE_DIR, 'media'))

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# Bank details and payment links on profiles. Only turn this on once the connection to this
# server uses HTTPS all the way.
ENABLE_PAY_DETAILS = os.environ.get('DJANGO_ENABLE_PAY_DETAILS', '').lower() in ('1', 'true', 'yes')

# Phone notifications. The key pair is made on first use; losing it means everyone has to turn
# notifications on again. Push services want a way to reach whoever runs the site.
VAPID_KEY_FILE = os.environ.get('DJANGO_VAPID_KEY_FILE', BASE_DIR / '.vapid_key.pem')
PUSH_CONTACT = os.environ.get('DJANGO_PUSH_CONTACT', 'https://spiltbill.netlify.app')

# CORS
# The web app calls /api on its own origin (Netlify and Vite both proxy it), so other
# origins are only needed if you host the frontend somewhere without a proxy.
CORS_ALLOWED_ORIGINS = env_list('DJANGO_CORS_ORIGINS')

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': ['api.authentication.MemberTokenAuthentication'],
    'DEFAULT_PERMISSION_CLASSES': ['rest_framework.permissions.IsAuthenticated'],
    'DEFAULT_RENDERER_CLASSES': ['rest_framework.renderers.JSONRenderer'],
    'DEFAULT_THROTTLE_CLASSES': ['rest_framework.throttling.AnonRateThrottle'],
    'DEFAULT_THROTTLE_RATES': {'anon': '60/min'},
    'EXCEPTION_HANDLER': 'api.exceptions.with_error_message',
}
