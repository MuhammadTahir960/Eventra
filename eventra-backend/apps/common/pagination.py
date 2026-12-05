from rest_framework.pagination import PageNumberPagination


class LastPagePagination(PageNumberPagination):
    """A page number past the end gets the last page instead of a 404."""

    def get_page_number(self, request, paginator):
        number = super().get_page_number(request, paginator)
        try:
            return min(int(number), paginator.num_pages)
        except ValueError:
            return number
