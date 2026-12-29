from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import GroupViewSet, MemberViewSet, PaymentViewSet, ReceiptViewSet
from .views_extra import (
    ActivityView, BudgetsView, CategoryViewSet, CommentsView, CommentViewSet, InvitedView, InviteView,
    PayDetailsView, PushView,
)

router = DefaultRouter()
router.register(r'groups', GroupViewSet)
router.register(r'members', MemberViewSet)
router.register(r'receipts', ReceiptViewSet)
router.register(r'payments', PaymentViewSet)
router.register(r'comments', CommentViewSet)
router.register(r'categories', CategoryViewSet)

urlpatterns = [
    path('groups/invited/', InvitedView.as_view()),
    path('groups/<uuid:pk>/invite/', InviteView.as_view()),
    path('groups/<uuid:pk>/activity/', ActivityView.as_view()),
    path('receipts/<uuid:pk>/comments/', CommentsView.as_view()),
    path('members/pay_details/', PayDetailsView.as_view()),
    path('members/<uuid:pk>/pay_details/', PayDetailsView.as_view()),
    path('budgets/', BudgetsView.as_view()),
    path('push/', PushView.as_view()),
    path('', include(router.urls)),
]
