#include <iostream>
#include <string>

struct MinStack {
  struct Node {
    long long val;
    long long curMin;
    Node* next;
  };

  Node* head = nullptr;

  ~MinStack() {
    while (head != nullptr) {
      Node* tmp = head;
      head = head->next;
      delete tmp;
    }
  }

  void push(long long x) {
    long long m = head == nullptr ? x : (x < head->curMin ? x : head->curMin);
    head = new Node{x, m, head};
  }

  void pop() {
    if (head == nullptr) return;
    Node* tmp = head;
    head = head->next;
    delete tmp;
  }

  bool empty() const {
    return head == nullptr;
  }

  // Named min_element as an intentional identifier trap; does not call std::min_element.
  long long min_element() const {
    return head->curMin;
  }
};

int main() {
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);
  int q;
  if (!(std::cin >> q)) return 0;
  MinStack st;
  std::string op;
  for (int i = 0; i < q; ++i) {
    std::cin >> op;
    if (op == "PUSH") {
      long long x;
      std::cin >> x;
      st.push(x);
    } else if (op == "POP") {
      st.pop();
    } else if (op == "MIN") {
      if (st.empty()) {
        std::cout << "EMPTY\n";
      } else {
        std::cout << st.min_element() << '\n';
      }
    }
  }
  return 0;
}
